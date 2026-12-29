/*
*input.ts
*Autor/es: Cris-tian-B/Honey-dev
*Fecha: 26/12/2026
*HoneySoft
*Controles del emulador con varias teclas presionadas a la vez
*/
import type { CliRenderer, KeyEvent } from "@opentui/core";
import { Controller, type ButtonKey, type NES } from "jsnes";
import { dlopen } from "bun:ffi";

// Nombre de tecla en openTUI -> botón de la NES y código virtual de Windows
const teclas: Record<string, { boton: ButtonKey; codigo: number }> = {
    up: { boton: Controller.BUTTON_UP, codigo: 0x26 },
    down: { boton: Controller.BUTTON_DOWN, codigo: 0x28 },
    left: { boton: Controller.BUTTON_LEFT, codigo: 0x25 },
    right: { boton: Controller.BUTTON_RIGHT, codigo: 0x27 },
    x: { boton: Controller.BUTTON_A, codigo: 0x58 },
    z: { boton: Controller.BUTTON_B, codigo: 0x5a },
    return: { boton: Controller.BUTTON_START, codigo: 0x0d },
    space: { boton: Controller.BUTTON_SELECT, codigo: 0x20 },
};

export type GameInput = {
    // Se llama antes de cada frame
    poll: () => void;
    close: () => void;
};

export function createInput(renderer: CliRenderer, nes: NES): GameInput {
    if (process.platform === "win32") {
        return inputWindows(renderer, nes);
    }
    return inputTerminal(renderer, nes);
}

/* Windows: se consulta el estado real del teclado, sirve en cualquier terminal */
function inputWindows(renderer: CliRenderer, nes: NES): GameInput {
    const { symbols: user32 } = dlopen("user32.dll", {
        GetAsyncKeyState: { args: ["i32"], returns: "i16" },
    });
    // Evita que las teclas de otra ventana muevan el juego
    let enfocado = true;
    const alEnfocar = () => {
        enfocado = true;
    };
    const alDesenfocar = () => {
        enfocado = false;
    };
    renderer.on("focus", alEnfocar);
    renderer.on("blur", alDesenfocar);

    return {
        poll() {
            for (const { boton, codigo } of Object.values(teclas)) {
                // El bit más alto indica que la tecla está presionada
                if (enfocado && (user32.GetAsyncKeyState(codigo) & 0x8000) !== 0) {
                    nes.buttonDown(1, boton);
                } else {
                    nes.buttonUp(1, boton);
                }
            }
        },
        close() {
            renderer.off("focus", alEnfocar);
            renderer.off("blur", alDesenfocar);
        },
    };
}

/* Linux/macOS: protocolo de teclado Kitty; si no existe, se suelta por tiempo */
function inputTerminal(renderer: CliRenderer, nes: NES): GameInput {
    // Solo para terminales que no avisan cuando se suelta una tecla
    const keyHoldMs = 300;

    const temporizadores = new Map<ButtonKey, ReturnType<typeof setTimeout>>();
    // Se activa al recibir el primer evento de tecla soltada
    let avisaSoltar = false;

    const soltar = (boton: ButtonKey) => {
        clearTimeout(temporizadores.get(boton));
        temporizadores.delete(boton);
        nes.buttonUp(1, boton);
    };

    const alPresionar = (key: KeyEvent) => {
        const tecla = teclas[key.name];
        if (!tecla) {
            return;
        }
        clearTimeout(temporizadores.get(tecla.boton));
        nes.buttonDown(1, tecla.boton);
        if (!avisaSoltar) {
            temporizadores.set(
                tecla.boton,
                setTimeout(() => soltar(tecla.boton), keyHoldMs),
            );
        }
    };

    const alSoltar = (key: KeyEvent) => {
        if (!avisaSoltar) {
            avisaSoltar = true;
            // Las teclas que sigan presionadas ya no deben caducar
            for (const temporizador of temporizadores.values()) {
                clearTimeout(temporizador);
            }
            temporizadores.clear();
        }
        const tecla = teclas[key.name];
        if (tecla) {
            soltar(tecla.boton);
        }
    };

    renderer.keyInput.on("keypress", alPresionar);
    renderer.keyInput.on("keyrelease", alSoltar);

    return {
        poll() {},
        close() {
            renderer.keyInput.off("keypress", alPresionar);
            renderer.keyInput.off("keyrelease", alSoltar);
            for (const temporizador of temporizadores.values()) {
                clearTimeout(temporizador);
            }
            temporizadores.clear();
        },
    };
}
