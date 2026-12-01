// Copia el .wasm del lector de códigos de barras a public/zxing/ para servirlo desde nuestro
// dominio (por defecto la librería lo pide a jsDelivr). Se ejecuta en predev y prebuild.
import { copyFileSync, mkdirSync } from "node:fs";

mkdirSync("public/zxing", { recursive: true });
copyFileSync("node_modules/zxing-wasm/dist/reader/zxing_reader.wasm", "public/zxing/zxing_reader.wasm");
console.log("zxing_reader.wasm copiado a public/zxing/");
