// Writes FBX for programs that can't open glTF. Every mesh keeps its place, UVs, normals and material name.
import { T } from "./scene";
import { mergeVertices } from "three/addons/utils/BufferGeometryUtils.js";
const list = (a, digits) => {
  const out = new Array(a.length);
  for (let i = 0; i < a.length; i++) out[i] = digits ? +a[i].toFixed(digits) : a[i];
  return `*${a.length} {\n\t\t\ta: ${out.join(",")}\n\t\t}`;
};
const clean = (s) => String(s).replace(/[^\p{L}\p{N} _.-]/gu, "_").slice(0, 60) || "Part";
export function writeFbx(root, materialName) {
  root.updateMatrixWorld(true);
  const objects = [],
    links = [],
    materials = new Map();
  let id = 1000000;
  const normalMatrix = new T.Matrix3(),
    v = new T.Vector3();
  const box = new T.Box3();
  root.traverse((o) => {
    if (!o.isMesh || !o.geometry.attributes.position?.count) return;
    const instances = o.isInstancedMesh ? o.count : 1;
    let g = o.geometry.clone();
    // Skinned and morphing models are written in the pose the file shows.
    if (o.isSkinnedMesh || g.morphAttributes.position) {
      const p = new Float32Array(g.attributes.position.count * 3);
      for (let i = 0; i < p.length / 3; i++) o.getVertexPosition(i, v).toArray(p, i * 3);
      g.setAttribute("position", new T.BufferAttribute(p, 3));
      g.deleteAttribute("normal");
    }
    for (const name of Object.keys(g.attributes)) if (!["position", "normal", "uv"].includes(name)) g.deleteAttribute(name);
    g.morphAttributes = {};
    if (!g.index) g = mergeVertices(g);
    if (!g.attributes.normal) g.computeVertexNormals();
    const { position, normal, uv } = g.attributes,
      index = g.index.array;
    for (let n = 0; n < instances; n++) {
      const matrix = o.matrixWorld.clone();
      if (o.isInstancedMesh) {
        const m = new T.Matrix4();
        o.getMatrixAt(n, m);
        matrix.multiply(m);
      }
      normalMatrix.getNormalMatrix(matrix);
      const mirrored = matrix.determinant() < 0;
      const points = new Float64Array(position.count * 3);
      for (let i = 0; i < position.count; i++) {
        v.fromBufferAttribute(position, i).applyMatrix4(matrix);
        box.expandByPoint(v);
        v.toArray(points, i * 3);
      }
      // One normal and UV for each corner, since that is the form every reader accepts.
      const corners = new Int32Array(index.length),
        polygons = new Int32Array(index.length),
        normals = new Float32Array(index.length * 3);
      for (let i = 0; i < index.length; i += 3) {
        const face = mirrored ? [index[i], index[i + 2], index[i + 1]] : [index[i], index[i + 1], index[i + 2]];
        face.forEach((c, k) => {
          corners[i + k] = c;
          polygons[i + k] = k === 2 ? -c - 1 : c;
          v.fromBufferAttribute(normal, c).applyMatrix3(normalMatrix).normalize().toArray(normals, (i + k) * 3);
        });
      }
      const uvs = uv && new Float32Array(uv.count * 2);
      if (uv)
        for (let i = 0; i < uv.count; i++) {
          uvs[i * 2] = uv.getX(i);
          uvs[i * 2 + 1] = 1 - uv.getY(i); // glTF counts from the top.
        }
      const geometry = ++id,
        model = ++id,
        source = [o.material].flat()[0],
        label = clean(o.name || o.parent?.name || "Part") + (instances > 1 ? "_" + (n + 1) : "");
      if (!materials.has(source)) materials.set(source, [++id, materialName(source)]);
      objects.push(`	Geometry: ${geometry}, "Geometry::${label}", "Mesh" {
		Properties70: {
		}
		GeometryVersion: 124
		Vertices: ${list(points, 6)}
		PolygonVertexIndex: ${list(polygons)}
		LayerElementNormal: 0 {
			Version: 101
			Name: ""
			MappingInformationType: "ByPolygonVertex"
			ReferenceInformationType: "Direct"
			Normals: ${list(normals, 5)}
		}${
      uvs
        ? `
		LayerElementUV: 0 {
			Version: 101
			Name: "UVMap"
			MappingInformationType: "ByPolygonVertex"
			ReferenceInformationType: "IndexToDirect"
			UV: ${list(uvs, 6)}
			UVIndex: ${list(corners)}
		}`
        : ""
    }
		LayerElementMaterial: 0 {
			Version: 101
			Name: ""
			MappingInformationType: "AllSame"
			ReferenceInformationType: "IndexToDirect"
			Materials: *1 {
			a: 0
		}
		}
		Layer: 0 {
			Version: 100
			LayerElement:  {
				Type: "LayerElementNormal"
				TypedIndex: 0
			}${
        uvs
          ? `
			LayerElement:  {
				Type: "LayerElementUV"
				TypedIndex: 0
			}`
          : ""
      }
			LayerElement:  {
				Type: "LayerElementMaterial"
				TypedIndex: 0
			}
		}
	}
	Model: ${model}, "Model::${label}", "Mesh" {
		Version: 232
		Properties70:  {
			P: "DefaultAttributeIndex", "int", "Integer", "",0
			P: "Lcl Translation", "Lcl Translation", "", "A",0,0,0
			P: "Lcl Rotation", "Lcl Rotation", "", "A",0,0,0
			P: "Lcl Scaling", "Lcl Scaling", "", "A",1,1,1
		}
		Shading: T
		Culling: "CullingOff"
	}`);
      links.push([geometry, model], [model, 0], [materials.get(source)[0], model]);
    }
    g.dispose();
  });
  if (!links.length) throw Error("No mesh found");
  for (const [m, [key, name]] of materials) {
    const c = m.color || { r: 0.8, g: 0.8, b: 0.8 };
    objects.push(`	Material: ${key}, "Material::${name}", "" {
		Version: 102
		ShadingModel: "phong"
		MultiLayer: 0
		Properties70:  {
			P: "DiffuseColor", "Color", "", "A",${c.r},${c.g},${c.b}
		}
	}`);
  }
  const count = links.length / 3;
  const property = (name, type, value) => `		P: "${name}", "${type}", "${type === "int" ? "Integer" : "Number"}", "",${value}`;
  const text = `; FBX 7.4.0 project file
; Written by Polydon

FBXHeaderExtension:  {
	FBXHeaderVersion: 1003
	FBXVersion: 7400
	Creator: "Polydon"
}
GlobalSettings:  {
	Version: 1000
	Properties70:  {
${[["UpAxis", "int", 1], ["UpAxisSign", "int", 1], ["FrontAxis", "int", 2], ["FrontAxisSign", "int", 1], ["CoordAxis", "int", 0], ["CoordAxisSign", "int", 1], ["OriginalUpAxis", "int", 1], ["OriginalUpAxisSign", "int", 1], ["UnitScaleFactor", "double", 100], ["OriginalUnitScaleFactor", "double", 100]].map((p) => property(...p)).join("\n")}
	}
}
Documents:  {
	Count: 1
	Document: 999999, "", "Scene" {
		Properties70:  {
		}
		RootNode: 0
	}
}
References:  {
}
Definitions:  {
	Version: 100
	Count: ${count * 2 + materials.size + 1}
	ObjectType: "GlobalSettings" {
		Count: 1
	}
	ObjectType: "Geometry" {
		Count: ${count}
	}
	ObjectType: "Model" {
		Count: ${count}
	}
	ObjectType: "Material" {
		Count: ${materials.size}
	}
}
Objects:  {
${objects.join("\n")}
}
Connections:  {
${links.map(([a, b]) => `	C: "OO",${a},${b}`).join("\n")}
}
`;
  const size = box.getSize(v);
  return { text, size: [size.x, size.z, size.y] };
}
