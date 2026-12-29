#!/usr/bin/env bun

/*
*index.ts
*Autor/es: Cris-tian-B/Honey-dev
*Fecha: 26/12/2026
*HoneySoft
*Menú principal: carga de ROMs, paneles de información y controles, y arranque del juego
*/
import {
    CliRenderer,
    createCliRenderer,
    RGBA,
    FrameBufferRenderable,
    OptimizedBuffer,
    ASCIIFontRenderable,
    BoxRenderable,
    SelectRenderable,
    SelectRenderableEvents,
    TextRenderable,
    StyledText,
    t,
    fg,
    bold,
    link,
    underline,
    type MouseEvent,
    type KeyEvent,
    type SelectOption,
    measureText,
} from "@opentui/core";
import { existsSync } from "node:fs";
import { readFile, readdir, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, dirname, extname, join, resolve, sep } from "node:path";
import { startEmulator } from "./emu.ts";

const bgColor = RGBA.fromInts(10, 10, 30);
const transparentColor = RGBA.fromValues(0, 0, 0, 0);
const titleColor = "#F0F8FF";
const colorBorder = "#8A2BE2";
const isCompiled = import.meta.dir.includes("~BUN") || import.meta.dir.includes("$bunfs");
const projectFolder = isCompiled ? dirname(process.execPath) : import.meta.dir;
const romDirectoryConfig = join(projectFolder, "rom-directory.json");

type RomFile = { path: string; name: string };
type BrowserEntry =
    | { kind: "parent"; path: string; name: string }
    | { kind: "directory"; path: string; name: string }
    | { kind: "rom"; path: string; name: string }
    | { kind: "addAll"; path: string; name: string };

function redrawPattern(buffer: OptimizedBuffer): void {
    const dotColor = RGBA.fromInts(50, 50, 80);

    // fila y columna recorren el búfer para dibujar el patrón de puntos
    for (let fila = 0; fila < buffer.height; fila++) {
        for (let columna = 0; columna < buffer.width; columna++) {
            if ((columna + fila) % 5 === 0) {
                buffer.drawText(".", columna, fila, dotColor);
            }
        }
    }
}

let patternBufferRenderable: FrameBufferRenderable | null = null;
let titleRenderable: ASCIIFontRenderable | null = null;
let menuBoxRenderable: BoxRenderable | null = null;
let footerRenderable: TextRenderable | null = null;
let statusRenderable: TextRenderable | null = null;
let menuSelectRenderable: SelectRenderable | null = null;
let browserBoxRenderable: BoxRenderable | null = null;
let informationBoxRenderable: BoxRenderable | null = null;
let informationTextRenderable: TextRenderable | null = null;
let controlsBoxRenderable: BoxRenderable | null = null;
let browserPathRenderable: TextRenderable | null = null;
let browserStatusRenderable: TextRenderable | null = null;
let browserSelectRenderable: SelectRenderable | null = null;
let browserEntries: BrowserEntry[] = [];
let loadedRoms: RomFile[] = [];
let romCargada: RomFile | null = null;
let currentBrowserPath = homedir();
let browserReadToken = 0;
let keypressHandler: ((key: KeyEvent) => void) | null = null;
let activeRenderer: CliRenderer | null = null;
let isEmulatorRunning = false;

function isRomFile(name: string): boolean {
    const romExtensions = new Set([".nes"]);

    return romExtensions.has(extname(name).toLowerCase());
}

let statusMessage = "";

/* Columna inicial para que un texto quede centrado */
function centerColumn(text: string, width: number): number {
    return Math.max(0, Math.floor((width - text.length) / 2));
}

/* Centra el estado y los botones; si no caben en una línea, usa varias */
function layoutFooter(width: number, height: number): void {
    const footerItems = ["[p] Directorio", "[i] Acerca de", "[e] Controles", "[y] Iniciar ROM", "[q] Salir"];

    const lines: string[] = [];
    for (const item of footerItems) {
        const last = lines.at(-1);
        if (last !== undefined && last.length + item.length + 3 <= width) {
            lines[lines.length - 1] = `${last} | ${item}`;
        } else {
            lines.push(item);
        }
    }
    const footerTop = Math.max(0, height - 1 - lines.length);

    if (footerRenderable) {
        // Cada línea se rellena para quedar centrada respecto a la más larga
        const longest = Math.max(...lines.map((line) => line.length));
        const block = lines.map((line) => " ".repeat(Math.floor((longest - line.length) / 2)) + line);
        footerRenderable.content = block.join("\n");
        footerRenderable.width = Math.max(1, Math.min(longest, width));
        footerRenderable.height = lines.length;
        footerRenderable.left = Math.max(0, Math.floor((width - longest) / 2));
        footerRenderable.top = footerTop;
    }
    if (statusRenderable) {
        statusRenderable.width = Math.max(1, Math.min(statusMessage.length, width));
        statusRenderable.left = centerColumn(statusMessage, width);
        statusRenderable.top = Math.max(0, footerTop - 1);
    }
    // El menú termina antes del estado (empieza en la fila 5)
    const menuHeight = Math.max(1, footerTop - 1 - 5);
    if (menuBoxRenderable) {
        menuBoxRenderable.height = menuHeight;
    }
    if (menuSelectRenderable) {
        menuSelectRenderable.height = Math.max(1, menuHeight - 2);
    }
}

function setStatus(message: string): void {
    statusMessage = message;
    if (!statusRenderable) {
        return;
    }
    statusRenderable.content = message;
    if (activeRenderer) {
        layoutFooter(activeRenderer.terminalWidth, activeRenderer.terminalHeight);
    }
}

type LinkHitRegion = { line: number; column: number; width: number; url: string };

function getLinkHitRegions(content: StyledText): LinkHitRegion[] {
    const regions: LinkHitRegion[] = [];
    let line = 0;
    let column = 0;

    for (const chunk of content.chunks) {
        let segmentColumn = column;
        let segmentWidth = 0;
        const flush = (url?: string) => {
            if (url && segmentWidth > 0) {
                regions.push({ line, column: segmentColumn, width: segmentWidth, url });
            }
            segmentColumn = column;
            segmentWidth = 0;
        };

        for (const character of chunk.text) {
            if (character === "\n") {
                flush(chunk.link?.url);
                line++;
                column = 0;
                segmentColumn = 0;
            } else {
                if (chunk.link) {
                    segmentWidth++;
                }
                column++;
            }
        }
        flush(chunk.link?.url);
    }

    return regions;
}

function getHoveredLink(event: MouseEvent, text: TextRenderable, regions: LinkHitRegion[]): string | null {
    const columna = event.x - text.screenX;
    const fila = event.y - text.screenY;
    return (
        regions.find(
            (region) => fila === region.line && columna >= region.column && columna < region.column + region.width,
        )?.url ?? null
    );
}

async function openLink(url: string): Promise<void> {
    const command =
        process.platform === "darwin"
            ? ["open", url]
            : process.platform === "win32"
              ? ["cmd.exe", "/c", "start", "", url]
              : ["xdg-open", url];

    try {
        const child = Bun.spawn(command, { stdin: "ignore", stdout: "ignore", stderr: "ignore" });
        const exitCode = await child.exited;
        if (exitCode !== 0) {
            console.error(`Failed to open link (exit code ${exitCode}): ${url}`);
        }
    } catch (error) {
        console.error(`Failed to open link ${url}:`, error);
    }
}

async function rememberRomDirectory(path: string): Promise<void> {
    await writeFile(romDirectoryConfig, `${JSON.stringify({ directory: resolve(path) }, null, 2)}\n`, "utf8");
    currentBrowserPath = resolve(path);
}

async function loadRememberedRomDirectory(): Promise<void> {
    let directory: string;
    try {
        const config = JSON.parse(await readFile(romDirectoryConfig, "utf8")) as { directory?: unknown };
        if (typeof config.directory !== "string" || config.directory.length === 0) {
            throw new Error("El archivo de configuración no contiene un directorio válido.");
        }
        directory = resolve(config.directory);
    } catch (error) {
        if (error instanceof Error && "code" in error && error.code === "ENOENT") {
            setStatus("No hay directorio de roms registrado");
            return;
        }
        const message = error instanceof Error ? error.message : String(error);
        setStatus(`No se pudo cargar la carpeta guardada: ${message}`);
        return;
    }

    try {
        const entries = await readdir(directory, { withFileTypes: true });
        const romPaths = entries
            .filter((entry) => entry.isFile() && isRomFile(entry.name))
            .map((entry) => resolve(directory, entry.name));
        currentBrowserPath = directory;
        const added = addRomsToMenu(romPaths);
        setStatus(
            romPaths.length > 0
                ? `${romPaths.length} ROM(s) cargadas desde la carpeta guardada; ${added} nueva(s)`
                : `La carpeta guardada no contiene ROMs: ${directory}`,
        );
    } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        setStatus(`No se pudo leer la carpeta guardada: ${message}`);
    }
}

function addRomsToMenu(paths: string[]): number {
    if (!menuSelectRenderable) {
        return 0;
    }

    let added = 0;
    for (const path of paths) {
        if (loadedRoms.some((rom) => rom.path === path)) {
            continue;
        }
        const rom = { path, name: basename(path) };
        loadedRoms.push(rom);
        added++;
    }

    menuSelectRenderable.options = loadedRoms.map((rom) => ({
        name: rom.name,
        description: rom.path,
    }));
    return added;
}

function closeBrowser(): void {
    if (!activeRenderer) {
        return;
    }
    browserReadToken++;
    if (browserBoxRenderable) {
        activeRenderer.root.remove(browserBoxRenderable);
    }
    browserBoxRenderable = null;
    browserPathRenderable = null;
    browserStatusRenderable = null;
    browserSelectRenderable = null;
    browserEntries = [];
    menuSelectRenderable?.focus();
}

function closeInformation(): void {
    if (!activeRenderer || !informationBoxRenderable) {
        return;
    }
    activeRenderer.root.remove(informationBoxRenderable);
    informationBoxRenderable = null;
    informationTextRenderable = null;
    activeRenderer.setMousePointer("default");
    menuSelectRenderable?.focus();
}

function closeControls(): void {
    if (!activeRenderer || !controlsBoxRenderable) {
        return;
    }
    activeRenderer.root.remove(controlsBoxRenderable);
    controlsBoxRenderable = null;
    menuSelectRenderable?.focus();
}

function openControls(renderer: CliRenderer): void {
    /* Teclas del juego (ver lib/input.ts y emu.ts) */
    const controlsText = [
        "Cruceta      Flechas",
        "Botón A      X",
        "Botón B      Z",
        "Start        Enter",
        "Select       Espacio",
        "Pausa        P",
        "",
        "Volver al menú   Q o Esc",
        "Salir            Ctrl+C",
    ].join("\n");

    if (controlsBoxRenderable) {
        return;
    }
    closeBrowser();
    closeInformation();

    controlsBoxRenderable = new BoxRenderable(renderer, {
        id: "emu-controls",
        border: true,
        borderStyle: "single",
        borderColor: colorBorder,
        titleColor: titleColor,
        backgroundColor: "#0f3460",
        position: "absolute",
        zIndex: 30,
        title: "Controles",
        titleAlignment: "center",
    });
    controlsBoxRenderable.add(
        new TextRenderable(renderer, {
            id: "emu-controls-text",
            left: 2,
            top: 1,
            content: controlsText,
            fg: titleColor,
            bg: "transparent",
        }),
    );
    renderer.root.add(controlsBoxRenderable);
    layoutBrowser(renderer.terminalWidth, renderer.terminalHeight);
}

function openInformation(renderer: CliRenderer): void {
    if (informationBoxRenderable) {
        return;
    }
    if (browserBoxRenderable) {
        closeBrowser();
    }
    closeControls();

    informationBoxRenderable = new BoxRenderable(renderer, {
        id: "emu-information",
        width: Math.max(1, Math.min(72, renderer.terminalWidth - 4)),
        height: Math.max(5, Math.min(12, renderer.terminalHeight - 4)),
        border: true,
        borderStyle: "single",
        borderColor: colorBorder,
        opacity: 0.9,
        titleColor: titleColor,
        backgroundColor: "#0f3460",
        position: "absolute",
        zIndex: 30,
        title: "Acerca de",
        titleAlignment: "center",
    });
    renderer.root.add(informationBoxRenderable);
    layoutBrowser(renderer.terminalWidth, renderer.terminalHeight);

    const informationContent = t`Menú gráfico para emulador de NES en openTUI
corriendo directamente en la terminal de comandos
Formato compatible: .nes
Autor: ${link("https://github.com/Cris-tian-B")(bold(fg("#fff")("Cris-tian-B/Honey-dev")))}
Framework: ${link("https://opentui.com/")(bold(fg("#fff")("openTUI")))}
Sitio: ${link("https://honeysoft.xyz")(bold(fg("#fff")("HoneySoft")))}
Emulador: ${link("https://jsnes.org/")(bold(fg("#fff")("jsnes")))}`;
    const informationText = new TextRenderable(renderer, {
        id: "emu-information-text",
        left: 1,
        top: 1,
        content: informationContent,
        fg: titleColor,
        bg: "transparent",
        wrapMode: "word",
    });
    informationTextRenderable = informationText;
    const linkRegions = getLinkHitRegions(informationContent);
    let hoveredUrl: string | null = null;
    const updateHoveredLink = (url: string | null) => {
        if (hoveredUrl === url) {
            return;
        }
        hoveredUrl = url;
        informationText.content = url
            ? new StyledText(
                  informationContent.chunks.map((chunk) => (chunk.link?.url === url ? underline(chunk) : chunk)),
              )
            : informationContent;
        renderer.setMousePointer(url ? "pointer" : "default");
    };
    informationText.onMouseDown = (event) => {
        if (event.button !== 0) {
            return;
        }
        const url = getHoveredLink(event, informationText, linkRegions);
        if (!url) {
            return;
        }
        event.preventDefault();
        event.stopPropagation();
        void openLink(url);
    };
    informationText.onMouseMove = (event) => {
        updateHoveredLink(getHoveredLink(event, informationText, linkRegions));
    };
    informationText.onMouseOut = () => updateHoveredLink(null);
    informationBoxRenderable.add(informationText);
}

function layoutBrowser(width: number, height: number): void {
    if (browserBoxRenderable) {
        const boxWidth = Math.max(1, Math.min(72, width - 4));
        const boxHeight = Math.max(3, Math.min(20, height - 4));
        browserBoxRenderable.left = Math.max(0, Math.floor((width - boxWidth) / 2));
        browserBoxRenderable.top = Math.max(0, Math.floor((height - boxHeight) / 2));
        browserBoxRenderable.width = boxWidth;
        browserBoxRenderable.height = boxHeight;

        if (browserPathRenderable) {
            browserPathRenderable.width = Math.max(1, boxWidth - 2);
        }
        if (browserStatusRenderable) {
            browserStatusRenderable.width = Math.max(1, boxWidth - 2);
            browserStatusRenderable.top = Math.max(1, boxHeight - 2);
        }
        if (browserSelectRenderable) {
            browserSelectRenderable.width = Math.max(1, boxWidth - 4);
            browserSelectRenderable.height = Math.max(1, boxHeight - 4);
        }
    }

    if (controlsBoxRenderable) {
        const boxWidth = Math.max(1, Math.min(40, width - 4));
        const boxHeight = Math.max(3, Math.min(13, height - 2));
        controlsBoxRenderable.left = Math.max(0, Math.floor((width - boxWidth) / 2));
        controlsBoxRenderable.top = Math.max(0, Math.floor((height - boxHeight) / 2));
        controlsBoxRenderable.width = boxWidth;
        controlsBoxRenderable.height = boxHeight;
    }

    if (informationBoxRenderable) {
        const boxWidth = Math.max(1, Math.min(72, width - 4));
        const boxHeight = Math.max(5, Math.min(12, height - 4));
        informationBoxRenderable.left = Math.max(0, Math.floor((width - boxWidth) / 2));
        informationBoxRenderable.top = Math.max(0, Math.floor((height - boxHeight) / 2));
        informationBoxRenderable.width = boxWidth;
        informationBoxRenderable.height = boxHeight;
        if (informationTextRenderable) {
            informationTextRenderable.width = Math.max(1, boxWidth - 2);
            informationTextRenderable.height = Math.max(1, boxHeight - 2);
        }
    }
}

/* Otras unidades de Windows (D:\\, E:\\...), visibles solo desde la raíz de una unidad */
function listOtherDrives(currentPath: string): BrowserEntry[] {
    if (process.platform !== "win32" || dirname(currentPath) !== currentPath) {
        return [];
    }

    return [..."ABCDEFGHIJKLMNOPQRSTUVWXYZ"]
        .map((letter) => `${letter}:\\`)
        .filter((drive) => drive !== currentPath.toUpperCase() && existsSync(drive))
        .map((drive) => ({ kind: "directory" as const, path: drive, name: drive }));
}

async function readBrowserDirectory(path: string): Promise<void> {
    if (!activeRenderer || !browserSelectRenderable || !browserPathRenderable || !browserStatusRenderable) {
        return;
    }

    currentBrowserPath = resolve(path);
    const readToken = ++browserReadToken;
    browserPathRenderable.content = currentBrowserPath;
    browserStatusRenderable.content = "Leyendo directorio...";
    browserSelectRenderable.options = [{ name: "Leyendo...", description: "" }];

    try {
        const entries = await readdir(currentBrowserPath, { withFileTypes: true });
        if (readToken !== browserReadToken || !browserSelectRenderable) {
            return;
        }

        const directories = entries
            .filter((entry) => entry.isDirectory())
            .sort((primera, segunda) => primera.name.localeCompare(segunda.name, undefined, { sensitivity: "base" }));
        const romFiles = entries
            .filter((entry) => entry.isFile() && isRomFile(entry.name))
            .sort((primera, segunda) => primera.name.localeCompare(segunda.name, undefined, { sensitivity: "base" }));

        browserEntries = [];
        const parentPath = dirname(currentBrowserPath);
        if (parentPath !== currentBrowserPath && currentBrowserPath !== sep) {
            browserEntries.push({ kind: "parent", path: parentPath, name: ".." });
        }
        browserEntries.push(...listOtherDrives(currentBrowserPath));
        // Explorar no cierra la ventana: cargar toda la carpeta es una opción aparte
        if (romFiles.length > 0) {
            const label = `Agregar las ${romFiles.length} ROM(s) de esta carpeta`;
            browserEntries.push({ kind: "addAll", path: currentBrowserPath, name: label });
        }
        browserEntries.push(
            ...directories.map((entry) => ({
                kind: "directory" as const,
                path: resolve(currentBrowserPath, entry.name),
                name: entry.name,
            })),
        );
        browserEntries.push(
            ...romFiles.map((entry) => ({
                kind: "rom" as const,
                path: resolve(currentBrowserPath, entry.name),
                name: entry.name,
            })),
        );

        browserSelectRenderable.options = browserEntries.map((entry): SelectOption => ({
            name:
                entry.kind === "directory"
                    ? `[DIR] ${entry.name}`
                    : entry.kind === "rom"
                      ? `[ROM] ${entry.name}`
                      : entry.kind === "addAll"
                        ? `[+] ${entry.name}`
                        : "[..] Subir",
            description: entry.kind === "rom" ? entry.path : "",
        }));
        browserSelectRenderable.setSelectedIndex(0);
        browserStatusRenderable.content = `${romFiles.length} ROM(s) en esta carpeta`;
    } catch (error) {
        if (readToken !== browserReadToken) {
            return;
        }
        const message = error instanceof Error ? error.message : String(error);
        browserEntries = [];
        browserSelectRenderable.options = [];
        browserStatusRenderable.content = `No se pudo leer el directorio: ${message}`;
    }
}

function openBrowser(renderer: CliRenderer): void {
    if (browserBoxRenderable) {
        return;
    }
    activeRenderer = renderer;

    browserBoxRenderable = new BoxRenderable(renderer, {
        id: "rom-directory-browser",
        width: Math.max(1, Math.min(72, renderer.terminalWidth - 4)),
        height: Math.max(3, Math.min(20, renderer.terminalHeight - 4)),
        border: true,
        borderStyle: "single",
        borderColor: colorBorder,
        opacity: 0.6,
        titleColor: titleColor,
        backgroundColor: "#0f3460",
        position: "absolute",
        zIndex: 30,
        title: "Buscar ROMs",
        titleAlignment: "center",
    });
    renderer.root.add(browserBoxRenderable);
    browserPathRenderable = new TextRenderable(renderer, {
        id: "rom-browser-path",
        left: 1,
        top: 1,
        height: 1,
        content: currentBrowserPath,
        fg: titleColor,
        bg: "transparent",
        truncate: true,
    });
    browserBoxRenderable.add(browserPathRenderable);

    browserSelectRenderable = new SelectRenderable(renderer, {
        id: "rom-browser-list",
        left: 1,
        top: 2,
        options: [],
        backgroundColor: "transparent",
        focusedBackgroundColor: "transparent",
        selectedBackgroundColor: colorBorder,
        textColor: titleColor,
        selectedTextColor: titleColor,
        showDescription: false,
        showScrollIndicator: true,
    });
    browserBoxRenderable.add(browserSelectRenderable);
    browserSelectRenderable.focus();

    browserStatusRenderable = new TextRenderable(renderer, {
        id: "rom-browser-status",
        left: 1,
        top: Math.max(1, browserBoxRenderable.height - 2),
        width: Math.max(1, browserBoxRenderable.width - 2),
        height: 1,
        content: "",
        fg: titleColor,
        bg: "transparent",
        truncate: true,
    });
    browserBoxRenderable.add(browserStatusRenderable);
    layoutBrowser(renderer.terminalWidth, renderer.terminalHeight);

    browserSelectRenderable.on(SelectRenderableEvents.ITEM_SELECTED, async (index: number) => {
        const entry = browserEntries[index];
        if (!entry) {
            return;
        }
        if (entry.kind === "parent" || entry.kind === "directory") {
            void readBrowserDirectory(entry.path);
        } else if (entry.kind === "addAll") {
            const paths = browserEntries.filter((item) => item.kind === "rom").map((item) => item.path);
            const added = addRomsToMenu(paths);
            try {
                await rememberRomDirectory(entry.path);
                setStatus(`${paths.length} ROM(s) encontradas; ${added} nueva(s) agregada(s) al menú`);
            } catch (error) {
                const message = error instanceof Error ? error.message : String(error);
                setStatus(`${paths.length} ROM(s) cargadas, pero no se pudo guardar la carpeta: ${message}`);
            }
            closeBrowser();
        } else {
            const added = addRomsToMenu([entry.path]);
            try {
                await rememberRomDirectory(dirname(entry.path));
                setStatus(added ? `${entry.name} agregada al menú` : `${entry.name} ya estaba en el menú`);
            } catch (error) {
                const message = error instanceof Error ? error.message : String(error);
                setStatus(`${entry.name} agregada, pero no se pudo guardar la carpeta: ${message}`);
            }
            closeBrowser();
        }
    });

    void readBrowserDirectory(currentBrowserPath);
}

export function run(renderer: CliRenderer): void {
    activeRenderer = renderer;
    renderer.start();
    renderer.setBackgroundColor(bgColor);

    const titleText = "terminal illNES";
    const titleFont = "tiny";
    const { width: titleWidth } = measureText({ text: titleText, font: titleFont });

    patternBufferRenderable = new FrameBufferRenderable(renderer, {
        id: "pattern",
        width: renderer.terminalWidth,
        height: renderer.terminalHeight,
        position: "absolute",
        zIndex: 0,
        respectAlpha: true,
    });
    renderer.root.add(patternBufferRenderable);

    const patternBuffer = patternBufferRenderable.frameBuffer;
    redrawPattern(patternBuffer);

    const centerX = Math.floor(renderer.terminalWidth / 2) - Math.floor(titleWidth / 2);
    titleRenderable = new ASCIIFontRenderable(renderer, {
        id: "example-index-title",
        left: centerX,
        margin: 1,
        flexGrow: 1,
        text: titleText,
        font: titleFont,
        color: titleColor,
        backgroundColor: "transparent",
        position: "absolute",
        zIndex: 10,
    });
    renderer.root.add(titleRenderable);

    const menuLeft = 2;
    const menuWidth = Math.max(1, renderer.terminalWidth - 4);
    const menuTop = 5;
    const menuHeight = Math.max(1, renderer.terminalHeight - menuTop - 3);

    menuBoxRenderable = new BoxRenderable(renderer, {
        id: "example-menu-box",
        left: menuLeft,
        top: menuTop,
        width: menuWidth,
        height: menuHeight,
        border: true,
        borderStyle: "single",
        borderColor: colorBorder,
        titleColor: titleColor,
        backgroundColor: "transparent",
        position: "absolute",
        zIndex: 10,
        title: "| Cargar ROM |",
        titleAlignment: "center",
    });
    renderer.root.add(menuBoxRenderable);

    menuSelectRenderable = new SelectRenderable(renderer, {
        id: "rom-menu-list",
        left: 1,
        top: 1,
        width: Math.max(1, menuWidth - 4),
        height: Math.max(1, menuHeight - 2),
        options: [],
        backgroundColor: "transparent",
        focusedBackgroundColor: "transparent",
        selectedBackgroundColor: colorBorder,
        textColor: titleColor,
        selectedTextColor: titleColor,
        showDescription: false,
        showScrollIndicator: true,
    });
    menuBoxRenderable.add(menuSelectRenderable);
    menuSelectRenderable.focus();
    menuSelectRenderable.on(SelectRenderableEvents.ITEM_SELECTED, (index: number) => {
        romCargada = loadedRoms[index] ?? null;
        if (romCargada) {
            setStatus(`ROM seleccionada: ${romCargada.name}`);
        }
    });

    statusRenderable = new TextRenderable(renderer, {
        id: "rom-menu-status",
        width: 1,
        height: 1,
        content: "",
        fg: titleColor,
        bg: "transparent",
        position: "absolute",
        zIndex: 10,
        truncate: true,
    });
    renderer.root.add(statusRenderable);

    footerRenderable = new TextRenderable(renderer, {
        id: "example-menu-footer",
        content: "",
        fg: titleColor,
        bg: "transparent",
        truncate: false,
        position: "absolute",
        zIndex: 10,
    });
    renderer.root.add(footerRenderable);
    layoutFooter(renderer.terminalWidth, renderer.terminalHeight);

    renderer.setTerminalTitle("terminal illNES - Emulador NES");
    renderer.on("resize", (width, height) => {
        if (width <= 0 || height <= 0) {
            return;
        }

        if (patternBufferRenderable) {
            patternBufferRenderable.width = width;
            patternBufferRenderable.height = height;
        }

        const patternBuffer = patternBufferRenderable?.frameBuffer;
        if (patternBuffer) {
            patternBuffer.resize(width, height);
            patternBuffer.clear(transparentColor);
            redrawPattern(patternBuffer);
        }

        if (titleRenderable) {
            const { width: nextTitleWidth } = measureText({ text: titleText, font: titleFont });
            titleRenderable.left = Math.floor(width / 2) - Math.floor(nextTitleWidth / 2);
        }

        if (menuBoxRenderable) {
            const nextMenuWidth = Math.max(1, width - 4);
            const nextMenuHeight = Math.max(1, height - menuTop - 3);
            menuBoxRenderable.left = Math.max(0, Math.floor((width - nextMenuWidth) / 2));
            menuBoxRenderable.width = nextMenuWidth;
            menuBoxRenderable.top = 5;
            menuBoxRenderable.height = nextMenuHeight;
            if (menuSelectRenderable) {
                menuSelectRenderable.width = Math.max(1, nextMenuWidth - 4);
                menuSelectRenderable.height = Math.max(1, nextMenuHeight - 2);
            }
        }

        layoutFooter(width, height);
        layoutBrowser(width, height);
    });

    async function launchSelectedRom(): Promise<void> {
        if (!menuSelectRenderable || romCargada === null) {
            setStatus("No hay ROMs cargadas");
            return;
        }
        const selectedOption = menuSelectRenderable.getSelectedOption();
        if (!selectedOption) {
            setStatus("Selección inválida");
            return;
        }
        const rom = romCargada;
        if (!rom) {
            setStatus("ROM no encontrada en lista");
            return;
        }
        setStatus(`Iniciando ${rom.name}...`);

        try {
            isEmulatorRunning = true;
            // Se quita el menú antes de iniciar el emulador
            if (menuBoxRenderable) {
                renderer.root.remove(menuBoxRenderable);
            }
            if (titleRenderable) {
                renderer.root.remove(titleRenderable);
            }
            if (statusRenderable) {
                renderer.root.remove(statusRenderable);
            }
            if (footerRenderable) {
                renderer.root.remove(footerRenderable);
            }
            if (patternBufferRenderable) {
                renderer.root.remove(patternBufferRenderable);
            }
            if (browserBoxRenderable) {
                closeBrowser();
            }
            if (informationBoxRenderable) {
                closeInformation();
            }
            closeControls();

            await startEmulator(renderer, rom.path);

            // Se elimina cualquier lienzo que haya dejado el emulador
            try {
                const rootChildren = (renderer.root as any).children || [];
                const leftoverCanvas = rootChildren.find((hijo: any) => hijo.id === "canvas");
                if (leftoverCanvas) {
                    renderer.root.remove(leftoverCanvas);
                }
            } catch {}

            // Se restaura el menú al salir del emulador
            renderer.root.add(patternBufferRenderable!);
            renderer.root.add(titleRenderable!);
            renderer.root.add(menuBoxRenderable!);
            renderer.root.add(statusRenderable!);
            renderer.root.add(footerRenderable!);

            // Se recolocan el pie y el estado según el tamaño actual
            const altoTerminal = renderer.terminalHeight;
            layoutFooter(renderer.terminalWidth, altoTerminal);
            if (menuBoxRenderable) {
                const nextMenuWidth = Math.max(1, renderer.terminalWidth - 4);
                const nextMenuHeight = Math.max(1, altoTerminal - 5 - 3);
                menuBoxRenderable.left = Math.max(0, Math.floor((renderer.terminalWidth - nextMenuWidth) / 2));
                menuBoxRenderable.width = nextMenuWidth;
                menuBoxRenderable.top = 5;
                menuBoxRenderable.height = nextMenuHeight;
                if (menuSelectRenderable) {
                    menuSelectRenderable.width = Math.max(1, nextMenuWidth - 4);
                    menuSelectRenderable.height = Math.max(1, nextMenuHeight - 2);
                }
            }
            if (patternBufferRenderable) {
                patternBufferRenderable.width = renderer.terminalWidth;
                patternBufferRenderable.height = altoTerminal;
                const bufferPatron = patternBufferRenderable.frameBuffer;
                if (bufferPatron) {
                    bufferPatron.resize(renderer.terminalWidth, altoTerminal);
                    bufferPatron.clear(bgColor);
                    redrawPattern(bufferPatron);
                }
            }
            if (titleRenderable) {
                const { width: nextTitleWidth } = measureText({ text: titleText, font: titleFont });
                titleRenderable.left = Math.floor(renderer.terminalWidth / 2) - Math.floor(nextTitleWidth / 2);
            }

            layoutFooter(renderer.terminalWidth, altoTerminal);
            menuSelectRenderable?.focus();
            setStatus(`Regresado al menú desde ${rom.name}`);
            renderer.setBackgroundColor(bgColor);
        } catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            // Se restaura el color de fondo antes del menú
            renderer.setBackgroundColor(bgColor);
            setStatus(`Error al iniciar emulador: ${message}`);
            // Se intenta restaurar el menú
            try {
                if (patternBufferRenderable) {
                    renderer.root.add(patternBufferRenderable);
                }
                if (titleRenderable) {
                    renderer.root.add(titleRenderable);
                }
                if (menuBoxRenderable) {
                    renderer.root.add(menuBoxRenderable);
                }
                if (statusRenderable) {
                    renderer.root.add(statusRenderable);
                }
                if (footerRenderable) {
                    renderer.root.add(footerRenderable);
                }
                menuSelectRenderable?.focus();
            } catch {}
        } finally {
            isEmulatorRunning = false;
            renderer.setBackgroundColor(bgColor);
        }
    }

    keypressHandler = (key: KeyEvent) => {
        // Durante el juego las teclas pertenecen al emulador
        if (isEmulatorRunning) {
            return;
        }

        if (key.name === "y" && !key.ctrl && !key.meta) {
            key.preventDefault();
            launchSelectedRom();
            return;
        }

        if (key.name === "p" && !key.ctrl && !key.meta) {
            key.preventDefault();
            if (browserBoxRenderable) {
                closeBrowser();
            } else {
                closeInformation();
                closeControls();
                openBrowser(renderer);
            }
            return;
        }

        if (key.name === "e" && !key.ctrl && !key.meta) {
            key.preventDefault();
            if (controlsBoxRenderable) {
                closeControls();
            } else {
                openControls(renderer);
            }
            return;
        }

        if (key.name === "i" && !key.ctrl && !key.meta) {
            key.preventDefault();
            if (informationBoxRenderable) {
                closeInformation();
            } else {
                openInformation(renderer);
            }
            return;
        }

        // Se ignora la repetición para que la "q" que cierra el juego no cierre también el programa
        if (key.name === "q" && !key.ctrl && !key.meta && key.eventType !== "repeat" && !key.repeated) {
            key.preventDefault();
            if (browserBoxRenderable) {
                closeBrowser();
            } else if (informationBoxRenderable) {
                closeInformation();
            } else if (controlsBoxRenderable) {
                closeControls();
            } else {
                renderer.destroy();
            }
        }

        if (key.name === "escape") {
            key.preventDefault();
            if (browserBoxRenderable) {
                closeBrowser();
            } else if (controlsBoxRenderable) {
                closeControls();
            } else {
                closeInformation();
            }
        } else if (browserBoxRenderable && key.name === "backspace") {
            key.preventDefault();
            const parentPath = dirname(currentBrowserPath);
            if (parentPath !== currentBrowserPath) {
                void readBrowserDirectory(parentPath);
            }
        }
    };
    renderer.keyInput.on("keypress", keypressHandler);
    void loadRememberedRomDirectory();
}

export function destroy(renderer: CliRenderer): void {
    renderer.clearFrameCallbacks();
    if (keypressHandler) {
        renderer.keyInput.off("keypress", keypressHandler);
    }
    if (browserBoxRenderable) {
        renderer.root.remove(browserBoxRenderable);
    }
    if (informationBoxRenderable) {
        renderer.root.remove(informationBoxRenderable);
    }
    if (controlsBoxRenderable) {
        renderer.root.remove(controlsBoxRenderable);
    }
    if (titleRenderable) {
        renderer.root.remove(titleRenderable);
    }
    if (menuBoxRenderable) {
        renderer.root.remove(menuBoxRenderable);
    }
    if (statusRenderable) {
        renderer.root.remove(statusRenderable);
    }
    if (footerRenderable) {
        renderer.root.remove(footerRenderable);
    }
    if (patternBufferRenderable) {
        renderer.root.remove(patternBufferRenderable);
    }
    activeRenderer = null;
    keypressHandler = null;
    browserBoxRenderable = null;
    informationBoxRenderable = null;
    informationTextRenderable = null;
    controlsBoxRenderable = null;
    browserPathRenderable = null;
    browserStatusRenderable = null;
    browserSelectRenderable = null;
    menuSelectRenderable = null;
    statusRenderable = null;
    footerRenderable = null;
    loadedRoms = [];
    browserEntries = [];
}

if (import.meta.main) {
    const renderer = await createCliRenderer({
        exitOnCtrlC: true,
        useMouse: true,
        enableMouseMovement: true,
        // Protocolo Kitty: avisa al soltar teclas, necesario para combinar botones
        useKittyKeyboard: { events: true, allKeysAsEscapes: true },
        // Al destruir el renderer se restaura la terminal y se termina el proceso
        onDestroy: () => {
            setTimeout(() => process.exit(0), 50);
        },
    });
    run(renderer);
}
