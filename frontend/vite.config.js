import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
export default defineConfig({
    plugins: [react()],
    build: {
        rollupOptions: {
            output: {
                // Tesseract loads English data by its fixed filename.
                assetFileNames: function (asset) { return asset.name === 'eng.traineddata.gz'
                    ? 'assets/ocr/[hash]/[name][extname]'
                    : 'assets/[name]-[hash][extname]'; },
            },
        },
    },
    server: {
        port: 3000,
    },
});
