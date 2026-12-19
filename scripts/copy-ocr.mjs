// Copia el lector de texto (OCR) a public/ocr para servirlo desde la propia app (sin CDN externo).
// Se ejecuta antes de "dev" y "build". La carpeta public/ocr no se versiona.
import { copyFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const pkg = (name) => dirname(require.resolve(`${name}/package.json`));
const out = join(process.cwd(), "public", "ocr");
mkdirSync(join(out, "lang"), { recursive: true });

copyFileSync(join(pkg("tesseract.js"), "dist", "worker.min.js"), join(out, "worker.min.js"));
for (const f of ["tesseract-core-lstm.wasm.js", "tesseract-core-simd-lstm.wasm.js", "tesseract-core-relaxedsimd-lstm.wasm.js"]) {
  copyFileSync(join(pkg("tesseract.js-core"), f), join(out, f));
}
copyFileSync(join(pkg("@tesseract.js-data/eng"), "4.0.0_best_int", "eng.traineddata.gz"), join(out, "lang", "eng.traineddata.gz"));
console.log("OCR copiado a public/ocr");
