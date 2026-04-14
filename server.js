import 'dotenv/config';
import { Client } from '@projectdysnomia/dysnomia';
import vosk from 'vosk';
import fs from 'fs';
import prism from 'prism-media';

const { DISCORD_TOKEN, VOSK_MODEL_PATH, CHANNEL_ID } = process.env;
const SAMPLE_RATE = 16000;

let voskModel;
const userStates = new Map();

async function init() {
    if (!fs.existsSync(VOSK_MODEL_PATH)) throw new Error("❌ Modelo no encontrado.");
    voskModel = new vosk.Model(VOSK_MODEL_PATH);
    console.log('✅ Modelo Vosk cargado.');
    bot.connect();
}

const bot = new Client(`Bot ${DISCORD_TOKEN}`, {
    gateway: { intents: ['guilds', 'guildVoiceStates'] }
});

// VAD manual: calcula el RMS (volumen) del buffer para detectar silencio
function isSpeech(buffer) {
    let sum = 0;
    for (let i = 0; i < buffer.length; i += 2) {
        sum += Math.abs(buffer.readInt16LE(i));
    }
    const rms = sum / (buffer.length / 2);
    return rms > 400;
}

// Downsampling: estéreo 48kHz (Int16LE) → mono 16kHz (Int16LE)
function resample48to16(buffer) {
    const output = Buffer.alloc(Math.floor(buffer.length / 6));
    for (let i = 0, j = 0; i < buffer.length; i += 12) {
        const left = buffer.readInt16LE(i);
        const right = buffer.readInt16LE(i + 2);
        output.writeInt16LE(Math.floor((left + right) / 2), j);
        j += 2;
    }
    return output;
}

function flushUser(userID) {
    const state = userStates.get(userID);
    if (!state) return;
    if (state.silenceTimer) {
        clearTimeout(state.silenceTimer);
        state.silenceTimer = null;
    }
    // finalResult() fuerza a vosk a terminar la utterance actual
    const final = state.recognizer.finalResult();
    if (final && final.text && final.text.trim().length > 1) {
        console.log(`\n✅ [${userID}]: ${final.text}`);
    }
    state.recognizer.reset();
}

function cleanupUser(userID) {
    const state = userStates.get(userID);
    if (!state) return;
    if (state.silenceTimer) clearTimeout(state.silenceTimer);
    state.recognizer.free();
    state.decoder.destroy();
    userStates.delete(userID);
}

bot.on('ready', async () => {
    console.log(`🤖 VoiceGuard en línea.`);

    let connection;
    try {
        connection = await bot.joinVoiceChannel(CHANNEL_ID, { selfDeaf: false });
    } catch (err) {
        console.error('❌ No se pudo unir al canal de voz:', err.message);
        return;
    }

    const opusStream = connection.receive('opus');

    opusStream.on('data', (opusData, userID) => {
        if (!userID) return;

        if (!userStates.has(userID)) {
            userStates.set(userID, {
                recognizer: new vosk.Recognizer({ model: voskModel, sampleRate: SAMPLE_RATE }),
                decoder: new prism.opus.Decoder({ frameSize: 960, channels: 2, rate: 48000 }),
                silenceTimer: null
            });
        }

        const state = userStates.get(userID);
        state.decoder.write(opusData);

        let pcm48;
        while ((pcm48 = state.decoder.read())) {
            const pcm16 = resample48to16(pcm48);

            if (!isSpeech(pcm16)) continue;

            // acceptWaveform devuelve true cuando vosk detecta fin de utterance
            const endOfUtterance = state.recognizer.acceptWaveform(pcm16);

            if (endOfUtterance) {
                // Vosk detectó silencio internamente: emitir resultado final
                if (state.silenceTimer) {
                    clearTimeout(state.silenceTimer);
                    state.silenceTimer = null;
                }
                const final = state.recognizer.result();
                if (final && final.text && final.text.trim().length > 1) {
                    console.log(`\n✅ [${userID}]: ${final.text}`);
                }
                state.recognizer.reset();
            } else {
                const partial = state.recognizer.partialResult().partial;
                if (partial && partial.trim() !== '') {
                    process.stdout.write(`\r🎙️ [${userID}]: ${partial.padEnd(50)}`);
                }

                // Reiniciar timer de silencio en cada frame de voz detectado
                if (state.silenceTimer) clearTimeout(state.silenceTimer);
                state.silenceTimer = setTimeout(() => {
                    state.silenceTimer = null;
                    flushUser(userID);
                }, 2000);
            }
        }
    });

    connection.on('error', err => {
        console.error('❌ Error en la conexión de voz:', err.message);
    });
});

// Limpiar estado cuando un usuario abandona el canal de voz
bot.on('voiceStateUpdate', (member, oldState, newState) => {
    const userID = member.id;
    const wasInChannel = oldState?.channelID === CHANNEL_ID;
    const isInChannel = newState?.channelID === CHANNEL_ID;

    if (wasInChannel && !isInChannel && userStates.has(userID)) {
        flushUser(userID);
        cleanupUser(userID);
        console.log(`\n👋 [${userID}] salió del canal, estado limpiado.`);
    }
});

bot.on('error', err => {
    console.error('❌ Error del bot:', err.message);
});

init();
