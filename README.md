
# terminal illNES

Emulador de NES que corre directamente en la terminal, hecho con [openTUI](https://opentui.com/) y [jsnes](https://jsnes.org/).

- Video a color con caracteres de medio bloque
- Audio en Windows y Linux
- Menú para buscar y cargar ROMs
- Ejecutable único, sin instalar dependencias

## Descargar y ejecutar

<img width="1079" height="644" alt="illnes-menu" src="https://github.com/user-attachments/assets/8d500fb6-456f-45ef-9087-106951b6b5d4" />

<img width="1079" height="644" alt="illnes-metroid" src="https://github.com/user-attachments/assets/ac0afca6-fadb-40ef-8092-f2d003369eea" />

<img width="1079" height="644" alt="illnes-kirby" src="https://github.com/user-attachments/assets/52adc373-b8c2-404f-a622-2926d08632ae" />

Descarga el archivo de tu sistema desde la sección **Releases** del repositorio.

**Windows** (PowerShell):

```powershell
.\terminal-illnes-windows-x64.exe
```

El ejecutable no está firmado, por lo que Windows puede mostrar una advertencia.

**Linux**:

```bash
chmod +x terminal-illnes-linux-x64
./terminal-illnes-linux-x64
```

## Ejecutar desde el código

Requiere [Bun](https://bun.com).

```bash
bun install
bun start
```

Para generar el ejecutable de tu sistema: `bun run compilar`.

## Cómo jugar

1. Presiona `p` y elige la carpeta o el archivo de tu ROM (`.nes`).
2. Para cargar una carpeta completa, elige `[+] Agregar las ROM(s)`. Después selecciona el juego con `Enter`.
3. Presiona `y` para iniciarlo.

| Control NES | Tecla |
| --- | --- |
| Cruceta | Flechas |
| A | X |
| B | Z |
| Start | Enter |
| Select | Espacio |
| Pausa | P |
| Volver al menú | Q o Esc |
| Salir | Ctrl+C |

## Requisitos

- Terminal con color de 24 bits.
- **Linux, sonido:** `pacat`, `aplay` o `ffplay` instalado.
- **Linux, varias teclas a la vez:** terminal con el protocolo de teclado de Kitty (Kitty, foot, WezTerm, Ghostty).
