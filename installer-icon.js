const fs = require("fs");
const sharp = require("sharp");
async function icon(){
  for(const id of require("./starter.json")){
    if(!fs.existsSync("Starter/"+id+"/"+id+"_preview.png")) throw Error("Run npm run starter before packaging.");
  }
  const logo = fs.readFileSync("ui/index.html","utf8").match(/<svg[^>]*>([\s\S]*?)<\/svg/)[1];
  const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="-6 -5 44 44"><rect x="-6" y="-5" width="44" height="44" rx="10" fill="#19191f"/>'+logo+'</svg>');
  const sizes = [16,24,32,48,64,128,256];
  const header = Buffer.alloc(6+16*sizes.length);
  header.writeUInt16LE(1,2);
  header.writeUInt16LE(sizes.length,4);
  let offset=header.length;
  const images=[];
  for(const [i,size] of sizes.entries()){
    const data=await sharp(svg).resize(size).png().toBuffer();
    const p=6+i*16;
    header[p]=header[p+1]=size%256;
    header.writeUInt16LE(1,p+4);
    header.writeUInt16LE(32,p+6);
    header.writeUInt32LE(data.length,p+8);
    header.writeUInt32LE(offset,p+12);
    offset+=data.length;
    images.push(data);
  }
  fs.mkdirSync("build",{recursive:true});
  fs.writeFileSync("build/icon.ico",Buffer.concat([header,...images]));
}
icon().catch(err=>{console.error(err);process.exitCode=1});
