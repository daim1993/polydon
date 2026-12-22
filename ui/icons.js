import {
  createIcons, Search, FolderPlus, Minus, Square, X, RefreshCw, Image, LayoutGrid, List, ArrowDownUp,
  ChevronDown, Keyboard, Settings2, Box, Boxes, Heart, Globe, Sun, Folder, Plus, Clock3, Layers, Blend,
  ChevronLeft, ChevronRight, FolderOpen, Download, ExternalLink, Trash2, MousePointer2, Orbit, GripVertical,
  Copy, Bookmark, BookmarkPlus, Tag, Library, SlidersHorizontal, Send, Sparkles, Camera, Grid3x3, RotateCw,
  Lightbulb, Pause, Pencil, Ellipsis, PackageOpen, Palette, CircleDot, ScanEye, House, ImagePlus, Check,
} from "lucide";
const icons = {
  Search, FolderPlus, Minus, Square, X, RefreshCw, Image, LayoutGrid, List, ArrowDownUp,
  ChevronDown, Keyboard, Settings2, Box, Boxes, Heart, Globe, Sun, Folder, Plus, Clock3, Layers, Blend,
  ChevronLeft, ChevronRight, FolderOpen, Download, ExternalLink, Trash2, MousePointer2, Orbit, GripVertical,
  Copy, Bookmark, BookmarkPlus, Tag, Library, SlidersHorizontal, Send, Sparkles, Camera, Grid3x3, RotateCw,
  Lightbulb, Pause, Pencil, Ellipsis, PackageOpen, Palette, CircleDot, ScanEye, House, ImagePlus, Check,
};
export const draw = (root = document) => createIcons({ icons, root });
export const icon = (n) => '<i data-lucide="' + n + '"></i>';
export const esc = (s) =>
  String(s).replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
export const btn = (id, i, t = "", title = "") =>
  `<button id="${id}"${title ? ` title="${esc(title)}" aria-label="${esc(title)}"` : ""}>${i ? icon(i) : ""}${esc(t)}</button>`;
