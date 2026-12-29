#!/usr/bin/env bun

/*
*emu.ts
*Autor/es: Cris-tian-B/Honey-dev
*Fecha: 26/12/2026
*HoneySoft
*Ejecuta una ROM de NES y dibuja la pantalla en la terminal
*/
import { createCliRenderer, FrameBufferRenderable, RGBA, type CliRenderer, type KeyEvent } from "@opentui/core";
import { NES } from "jsnes";
import { readFileSync } from "fs";
import { audioSampleRate, createAudioOutput } from "./lib/audio.ts";
import { createInput } from "./lib/input.ts";

export async function startEmulator(renderer: CliRenderer, romPath: string): Promise<void> {
    const nesAncho = 256;
    const nesAlto = 240;
    // Velocidad real de una NES NTSC
    const nesFps = 60.0988;

    // Cambian si se redimensiona la terminal durante el juego
    let columnas = renderer.terminalWidth;
    let filas = Math.max(1, renderer.terminalHeight - 1);
    let gridAncho = columnas;
    let gridAlto = filas * 2;
    let enPausa = false;

    const canvas = new FrameBufferRenderable(renderer, {
        id: "canvas",
        width: columnas,
        height: filas,
        position: "absolute",
        left: 0,
        top: 0,
    });
    renderer.root.add(canvas);
    let canvasAdded = true;
    renderer.start();

    const romData = readFileSync(romPath, { encoding: "binary" });
    let ultimoFrame: Uint32Array | null = null;

    const nes = new NES({
        onFrame: (frameBuffer: Uint32Array) => {
            ultimoFrame = frameBuffer;
        },
        onAudioSample: (left: number, right: number) => {
            audio?.writeSample(left, right);
        },
        // Debe coincidir con la frecuencia del reproductor (jsnes usa 48000 por defecto)
        sampleRate: audioSampleRate,
    });

    nes.loadROM(romData);
    const audio = createAudioOutput();
    const input = createInput(renderer, nes);

    function colorPromediado(
        columnaInicial: number,
        columnaFinal: number,
        filaInicial: number,
        filaFinal: number,
    ): RGBA {
        columnaFinal = Math.min(columnaFinal, nesAncho);
        filaFinal = Math.min(filaFinal, nesAlto);
        columnaInicial = Math.min(columnaInicial, nesAncho - 1);
        filaInicial = Math.min(filaInicial, nesAlto - 1);

        let sumaRojo = 0;
        let sumaVerde = 0;
        let sumaAzul = 0;
        let cantidadPixeles = 0;
        // fila y columna recorren los píxeles de la NES que caben en una celda
        for (let fila = filaInicial; fila < filaFinal; fila++) {
            const inicioFila = fila * nesAncho;
            for (let columna = columnaInicial; columna < columnaFinal; columna++) {
                const pixel = ultimoFrame?.[inicioFila + columna];
                if (pixel == null) {
                    continue;
                }
                sumaRojo += pixel & 0xff;
                sumaVerde += (pixel >> 8) & 0xff;
                sumaAzul += (pixel >> 16) & 0xff;
                cantidadPixeles++;
            }
        }
        if (cantidadPixeles === 0) {
            return RGBA.fromInts(0, 0, 0, 255);
        }
        return RGBA.fromInts(
            (sumaRojo / cantidadPixeles) | 0,
            (sumaVerde / cantidadPixeles) | 0,
            (sumaAzul / cantidadPixeles) | 0,
            255,
        );
    }

    function dibujarFrame() {
        if (!ultimoFrame) {
            return;
        }

        const pasoX = nesAncho / gridAncho;
        const pasoY = nesAlto / gridAlto;

        // filaCelda cuenta las filas de la terminal; cada celda muestra dos píxeles verticales
        for (let filaCelda = 0; filaCelda < filas; filaCelda++) {
            const pixelSuperior = filaCelda * 2;
            const pixelInferior = pixelSuperior + 1;

            const filaInicial = Math.floor(pixelSuperior * pasoY);
            const filaFinal = Math.min(filaInicial + 1, Math.floor((pixelSuperior + 1) * pasoY));
            const filaInicialAbajo = Math.floor(pixelInferior * pasoY);
            const filaFinalAbajo = Math.min(filaInicialAbajo + 1, Math.floor((pixelInferior + 1) * pasoY));

            // columna cuenta las celdas de la fila actual
            for (let columna = 0; columna < columnas; columna++) {
                const columnaInicial = Math.floor(columna * pasoX);
                const columnaFinal = Math.max(columnaInicial + 1, Math.floor((columna + 1) * pasoX));

                const colorArriba = colorPromediado(columnaInicial, columnaFinal, filaInicial, filaFinal);
                const colorAbajo = colorPromediado(columnaInicial, columnaFinal, filaInicialAbajo, filaFinalAbajo);

                canvas.frameBuffer.setCell(columna, filaCelda, "▀", colorArriba, colorAbajo);
            }
        }
    }

    function dibujarPausa() {
        const texto = " PAUSA - P para continuar ";
        const columna = Math.max(0, Math.floor((columnas - texto.length) / 2));
        canvas.frameBuffer.drawText(
            texto,
            columna,
            Math.floor(filas / 2),
            RGBA.fromInts(255, 255, 255, 255),
            RGBA.fromInts(0, 0, 0, 255),
        );
    }

    const handleResize = (width: number, height: number) => {
        if (width <= 0 || height <= 0) {
            return;
        }
        columnas = width;
        filas = Math.max(1, height - 1);
        gridAncho = columnas;
        gridAlto = filas * 2;
        canvas.width = columnas;
        canvas.height = filas;
        canvas.frameBuffer.resize(columnas, filas);
        dibujarFrame();
        if (enPausa) {
            dibujarPausa();
        }
    };
    renderer.on("resize", handleResize);

    let resolvePromise: (value: void | PromiseLike<void>) => void;
    let isCleaningUp = false;

    const promise = new Promise<void>((resolve) => {
        resolvePromise = resolve;
    });

    function cleanup() {
        if (isCleaningUp) {
            return;
        }
        isCleaningUp = true;

        clearInterval(interval);
        input.close();

        if (canvasAdded) {
            try {
                const rootChildren = (renderer.root as any).children || [];
                const isInTree = rootChildren.some((hijo: any) => hijo.id === "canvas");
                if (isInTree) {
                    renderer.root.remove(canvas);
                }
            } catch {}
            canvasAdded = false;
        }

        audio.close();
        renderer.keyInput.off("keypress", handleKeyDown);
        renderer.off("destroy", cleanup);
        renderer.off("resize", handleResize);

        resolvePromise();
    }

    const handleKeyDown = (key: KeyEvent) => {
        if (key.name === "escape" || key.name === "q") {
            cleanup();
        } else if (key.name === "p" && key.eventType !== "repeat" && !key.repeated) {
            enPausa = !enPausa;
            if (enPausa) {
                dibujarPausa();
            }
        }
    };

    renderer.keyInput.on("keypress", handleKeyDown);
    // Ctrl+C destruye el renderer: hay que detener el juego y el audio
    renderer.on("destroy", cleanup);

    // Los frames se calculan por tiempo real; setInterval por sí solo no es exacto
    const inicio = performance.now();
    let framesHechos = 0;
    const interval = setInterval(() => {
        try {
            const debidos = Math.floor(((performance.now() - inicio) * nesFps) / 1000);
            // Tras una pausa larga no se intenta recuperar todo
            if (debidos - framesHechos > 4) {
                framesHechos = debidos - 1;
            }
            // En pausa el tiempo avanza sin ejecutar frames
            if (enPausa) {
                framesHechos = debidos;
                return;
            }
            if (debidos <= framesHechos) {
                return;
            }
            while (framesHechos < debidos) {
                input.poll();
                nes.frame();
                framesHechos++;
            }
            dibujarFrame();
        } catch {
            cleanup();
        }
    }, 4);

    return promise;
}

if (import.meta.main) {
    const renderer = await createCliRenderer({
        targetFps: 60,
    });
    await startEmulator(renderer, "");
}
