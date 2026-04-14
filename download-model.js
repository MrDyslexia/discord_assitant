import https from 'https';
import fs from 'fs';
import path from 'path';
import { execSync } from 'child_process';

const MODEL_URL = 'https://alphacephei.com/vosk/models/vosk-model-es-0.42.zip';
const MODEL_DIR = './model';

async function download() {
    if (fs.existsSync(MODEL_DIR)) {
        console.log('✅ El modelo ya existe. Saltando descarga.');
        return;
    }

    console.log('⏳ Descargando modelo Vosk (español)... esto puede tardar unos minutos.');
    const zipPath = './model.zip';
    const file = fs.createWriteStream(zipPath);

    https.get(MODEL_URL, (response) => {
        response.pipe(file);
        file.on('finish', () => {
            file.close();
            console.log('📦 Extrayendo modelo...');
            try {
                // Usamos comando de sistema para evitar dependencias extra de unzip
                execSync(`unzip ${zipPath}`);
                const extractedDir = 'vosk-model-es-0.42';
                fs.renameSync(extractedDir, MODEL_DIR);
                fs.unlinkSync(zipPath);
                console.log('🚀 Modelo listo en ./model');
            } catch (err) {
                console.error('❌ Error extrayendo. Asegúrate de tener "unzip" instalado.');
            }
        });
    });
}

download();