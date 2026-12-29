/*
*audio.ts
*Autor/es: Cris-tian-B/Honey-dev
*Fecha: 26/12/2026
*HoneySoft
*Salida de audio del emulador: winmm (Windows) o un reproductor externo (Linux/macOS)
*/
import { dlopen, ptr } from "bun:ffi";

export const audioSampleRate = 44100;
// Muestras estéreo por bloque (~12 ms)
const framesPorBloque = 512;

export type AudioOutput = {
    writeSample: (left: number, right: number) => void;
    close: () => void;
};

type Destino = {
    write: (bloque: Int16Array) => void;
    close: () => void;
};

/* Windows: se escribe directo a la API waveOut, sin programas externos */
function abrirWaveOut(): Destino | null {
    const { symbols: winmm } = dlopen("winmm.dll", {
        waveOutOpen: { args: ["ptr", "u32", "ptr", "u64", "u64", "u32"], returns: "u32" },
        waveOutPrepareHeader: { args: ["u64", "ptr", "u32"], returns: "u32" },
        waveOutWrite: { args: ["u64", "ptr", "u32"], returns: "u32" },
        waveOutUnprepareHeader: { args: ["u64", "ptr", "u32"], returns: "u32" },
        waveOutReset: { args: ["u64"], returns: "u32" },
        waveOutClose: { args: ["u64"], returns: "u32" },
    });

    // Estructura WAVEFORMATEX: PCM, estéreo, 16 bits
    const formato = new DataView(new ArrayBuffer(18));
    formato.setUint16(0, 1, true);
    formato.setUint16(2, 2, true);
    formato.setUint32(4, audioSampleRate, true);
    formato.setUint32(8, audioSampleRate * 4, true);
    formato.setUint16(12, 4, true);
    formato.setUint16(14, 16, true);

    const salida = new BigUint64Array(1);
    // 0xFFFFFFFF = WAVE_MAPPER (dispositivo predeterminado)
    if (winmm.waveOutOpen(ptr(salida), 0xffffffff, ptr(formato), 0n, 0n, 0) !== 0) {
        return null;
    }
    const handle = salida[0]!;

    // 8 bloques en rotación; cada WAVEHDR mide 48 bytes en 64 bits
    const bloques = Array.from({ length: 8 }, () => {
        const datos = new Int16Array(framesPorBloque * 2);
        const header = new DataView(new ArrayBuffer(48));
        header.setBigUint64(0, BigInt(ptr(datos)), true);
        header.setUint32(8, datos.byteLength, true);
        winmm.waveOutPrepareHeader(handle, ptr(header), 48);
        return { datos, header };
    });

    return {
        write(bloque) {
            // 0x10 = WHDR_INQUEUE; si todos están ocupados se descarta para no acumular retraso
            const libre = bloques.find(({ header }) => (header.getUint32(24, true) & 0x10) === 0);
            if (!libre) {
                return;
            }
            libre.datos.set(bloque);
            winmm.waveOutWrite(handle, ptr(libre.header), 48);
        },
        close() {
            winmm.waveOutReset(handle);
            for (const { header } of bloques) {
                winmm.waveOutUnprepareHeader(handle, ptr(header), 48);
            }
            winmm.waveOutClose(handle);
        },
    };
}

/* Linux/macOS: PCM por stdin al primer reproductor instalado */
function abrirProceso(): Destino | null {
    const rate = String(audioSampleRate);
    const candidatos = [
        ["pacat", "--playback", "--format=s16le", `--rate=${rate}`, "--channels=2", "--latency-msec=60"],
        ["aplay", "-q", "-t", "raw", "-f", "S16_LE", "-r", rate, "-c", "2", "--buffer-time=80000", "-"],
        [
            "ffplay",
            "-f",
            "s16le",
            "-ar",
            rate,
            "-ch_layout",
            "stereo",
            "-nodisp",
            "-fflags",
            "nobuffer",
            "-loglevel",
            "quiet",
            "-i",
            "pipe:0",
        ],
    ];
    const comando = candidatos.find(([programa]) => Bun.which(programa!));
    if (!comando) {
        return null;
    }

    const child = Bun.spawn(comando, { stdin: "pipe", stdout: "ignore", stderr: "ignore" });
    let vivo = true;
    void child.exited.then(() => {
        vivo = false;
    });

    return {
        write(bloque) {
            if (!vivo) {
                return;
            }
            child.stdin.write(new Uint8Array(bloque.buffer.slice(0)));
            child.stdin.flush();
        },
        close() {
            vivo = false;
            // SIGKILL: no hay nada que guardar y así no queda ningún proceso abierto
            child.kill("SIGKILL");
        },
    };
}

export function createAudioOutput(): AudioOutput {
    // jsnes suena bajo; una ganancia mayor satura
    const ganancia = 1.5;

    let destino: Destino | null = null;
    try {
        destino = process.platform === "win32" ? abrirWaveOut() : abrirProceso();
    } catch {
        // Sin audio disponible el juego continúa en silencio
    }

    const bloque = new Int16Array(framesPorBloque * 2);
    let posicion = 0;
    const convertir = (muestra: number) => Math.round(Math.max(-1, Math.min(1, muestra * ganancia)) * 32767);

    return {
        writeSample(left, right) {
            if (!destino) {
                return;
            }
            bloque[posicion++] = convertir(left);
            bloque[posicion++] = convertir(right);
            if (posicion === bloque.length) {
                destino.write(bloque);
                posicion = 0;
            }
        },
        close() {
            destino?.close();
            destino = null;
        },
    };
}
