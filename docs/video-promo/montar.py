#!/usr/bin/env python3
"""Monta el video promocional a partir del storyboard y de las capturas de docs/.

Uso: python3 docs/video-promo/montar.py
Clips opcionales (de Google Flow): docs/video-promo/clips/escena01.mp4 y pulpo.mp4.
"""
import subprocess
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
DOCS = ROOT / "docs"
CLIPS = HERE / "clips"
OUT = HERE / "synapse-promo.mp4"

W, H, FPS = 1920, 1080, 30
BG, FG, MUTED, ACCENT = (10, 10, 15), (240, 242, 248), (150, 160, 180), (80, 230, 240)
FONTS = "/usr/share/fonts/noto/NotoSans-%s.ttf"


def font(size, bold=True):
    return ImageFont.truetype(FONTS % ("Bold" if bold else "Regular"), size)


WAVE = 2  # segundo del clip del pulpo en que empieza el saludo
HOOK = "¿Cansado de esperar a tus propias notas?"


CAP = "video-promo/capturas/video_"


def smooth(t):
    return t * t * (3 - 2 * t)


def centered(draw, y, text, size, color=FG, bold=True):
    draw.text((W / 2, y), text, font=font(size, bold), fill=color, anchor="mm")


def shot(name, dur, caption, zoom=(1.0, 1.08), focus=(0.5, 0.5)):
    """Captura con zoom suave hacia `focus` y rótulo debajo."""
    img = Image.open(DOCS / name).convert("RGB")
    scale = min(1780 / img.width, 900 / img.height)
    size = (round(img.width * scale), round(img.height * scale))
    pos = ((W - size[0]) // 2, 40 + (900 - size[1]) // 2)
    mask = Image.new("L", size, 0)
    ImageDraw.Draw(mask).rounded_rectangle((0, 0, size[0] - 1, size[1] - 1), 18, fill=255)
    base = Image.new("RGB", (W, H), BG)
    centered(ImageDraw.Draw(base), 1010, caption, 40)

    def frame(t):
        z = zoom[0] + (zoom[1] - zoom[0]) * smooth(t)
        cw, ch = img.width / z, img.height / z
        x = min(max(focus[0] * img.width - cw / 2, 0), img.width - cw)
        y = min(max(focus[1] * img.height - ch / 2, 0), img.height - ch)
        out = base.copy()
        out.paste(img.resize(size, Image.LANCZOS, box=(x, y, x + cw, y + ch)), pos, mask)
        return out

    return dur, frame


def card(dur, lines):
    """Pantalla de texto: lista de (texto, tamaño, color)."""
    img = Image.new("RGB", (W, H), BG)
    draw = ImageDraw.Draw(img)
    y = H / 2 - sum(s * 1.8 for _, s, _ in lines) / 2
    for text, size, color in lines:
        centered(draw, y + size * 0.9, text, size, color)
        y += size * 1.8
    return dur, lambda t: img


def metrics(dur):
    """Frame 2C: las cuatro métricas sobre la interfaz."""
    _, under = shot("synapsers_neon_island.png", dur, "Synapse.rs • Rust · Tauri v2 · Svelte 5")
    items = ["< 2 ms Quick Open", "10,000+ archivos", "ACP · MCP · OKF", "0 bytes de telemetría"]

    def frame(t):
        out = under(t)
        draw = ImageDraw.Draw(out)
        for i, text in enumerate(items):
            if t * dur < i * 0.4:
                break
            y = 90 + i * 100
            draw.rounded_rectangle((1340, y, 1860, y + 80), 16, fill=(18, 22, 34), outline=ACCENT, width=2)
            draw.text((1600, y + 40), text, font=font(34), fill=FG, anchor="mm")
        return out

    return dur, frame


def decode(path, dur, vf, size, start=0):
    raw = subprocess.run(
        ["ffmpeg", "-v", "error", "-ss", str(start), "-i", str(path), "-t", str(dur), "-vf", f"{vf},fps={FPS}",
         "-f", "rawvideo", "-pix_fmt", "rgb24", "-"],
        check=True, capture_output=True).stdout
    view, step = memoryview(raw), size[0] * size[1] * 3
    count = len(raw) // step

    def get(i):
        return Image.frombytes("RGB", size, view[min(i, count - 1) * step:][:step])

    return get, count


def hook_clip(path, dur, fallback):
    """Clip de la escena 01; el rótulo aparece sobre el final en negro."""
    if not path.exists():
        return fallback
    get, count = decode(path, dur, "scale=1920:1080:force_original_aspect_ratio=increase,crop=1920:1080", (W, H))

    def frame(t):
        i = int(t * dur * FPS)
        img = get(i) if i < count else Image.new("RGB", (W, H), BG)
        if t * dur >= 6.5:
            draw = ImageDraw.Draw(img)
            draw.text((W / 2, 880), HOOK, font=font(68), fill=FG, anchor="mm",
                      stroke_width=3, stroke_fill=BG)
        return img

    return dur, frame


def closing(dur, path):
    """Frame 8C: la mascota (animada si está el clip) y la URL."""
    if path.exists():
        # El clip trae barras laterales: se recorta el cuadrado central.
        get, _ = decode(path, dur, "crop=ih:ih,scale=820:820", (820, 820), WAVE)
    else:
        still = Image.open(ROOT / "src/shared/assets/synapsers_pulpo_kawaii.jpg").convert("RGB")
        still = still.resize((820, 820), Image.LANCZOS)
        get = lambda i: still

    def frame(t):
        mascot = get(int(t * dur * FPS))
        img = Image.new("RGB", (W, H), mascot.getpixel((4, 4)))
        img.paste(mascot, ((W - 820) // 2, 40))
        draw = ImageDraw.Draw(img)
        centered(draw, 920, "Synapse.rs", 64)
        centered(draw, 1000, "synapsers.app", 44, ACCENT)
        return img

    return dur, frame


def scenes():
    s2 = "Synapse.rs • Rust · Tauri v2 · Svelte 5 • 0 bytes de telemetría"
    s3 = "< 2 ms Quick Open (Nucleo) • 10,000+ archivos • Búsqueda full-text con Tantivy"
    s4 = "Arquitectura como código • D2 · Mermaid · PlantUML · ArchiMate · BPMN • ADRs conectados"
    s5 = "Baterías incluidas • Word · Excel · PDF · OpenAPI (Scalar) • 100% offline"
    s6 = "Agentes listos (ACP · MCP · OKF) • Ven y editan tu arquitectura • Sin quemar tokens"
    s7 = "Git + Diff Visual • Compara diagramas e imágenes • Modo píxel por píxel"
    hook = card(10, [(HOOK, 68, FG)])
    end = "synapsers.app • Linux · Windows · macOS"
    return [
        # 01: el problema (0:00)
        hook_clip(CLIPS / "escena01.mp4", 10, hook),
        # 02: arranque (0:10)
        card(2, [("synapsers", 90, FG), ("Un solo binario. Sin instaladores.", 40, MUTED)]),
        shot("synapsers.png", 2, s2),
        shot("synapsers_neon_island.png", 3, s2),
        metrics(3),
        # 03: búsqueda (0:20), con la bóveda de demostración de capturas/
        shot(CAP + "arbol.png", 3, s3, (1.2, 1.5), (0.0, 0.3)),
        shot(CAP + "quick_kind.png", 2.5, s3, (1.4, 1.6), (0.5, 0.36)),
        shot(CAP + "quick_camel.png", 3, s3, (1.4, 1.6), (0.5, 0.36)),
        shot(CAP + "fulltext.png", 3.5, s3, (1.35, 1.55), (0.5, 0.36)),
        # 04: arquitectura como código (0:32)
        shot("docs_d2_editor_y_diagrama.png", 5, s4),
        shot("docs_mermaid_secuencia.png", 4, s4),
        shot("docs_adr_enlaces_y_transclusion.png", 5, s4, (1.0, 1.25)),
        # 05: visores (0:46)
        shot("docs_word_visor.png", 3, s5),
        shot("docs_excel_visor.png", 3, s5),
        shot("docs_pdf_visor.png", 2, s5),
        shot("docs_openapi_visor.png", 2, s5),
        # 06: agentes (0:56)
        shot("docs_agente_conversacion.png", 4, s6),
        shot("docs_agente_conversacion.png", 6, s6, (1.3, 1.5), (1.0, 0.5)),
        shot("docs_agente_conversacion.png", 6, s6, (1.3, 1.45), (0.0, 0.5)),
        # 07: git y diff (1:12)
        shot(CAP + "git_log.png", 3, s7, (1.3, 1.45), (0.5, 0.45)),
        shot("arquitectura_diff__excalidraw_as_diagram.png", 3, s7),
        shot("arquitectura_diff__excalidraw_pixel_x_pixel.png", 4, s7, (1.0, 1.2)),
        # 08: cierre (1:22)
        shot("synapsers_neon.png", 1, end),
        shot("synapsers_rosa_dark.png", 1, end),
        shot("synapsers_rosa_light.png", 1, end),
        card(3, [("Tus archivos, tu disco, a velocidad nativa.", 58, FG),
                 ("Linux  ·  Windows  ·  macOS", 46, ACCENT),
                 ("synapsers.app  •  GPL-3.0-or-later", 38, MUTED)]),
        closing(2, CLIPS / "pulpo.mp4"),
    ]


def main():
    parts = scenes()
    black = Image.new("RGB", (W, H), BG)
    audio = [(CLIPS / "escena01.mp4", 0), (CLIPS / "pulpo.mp4", 88)]
    audio = [(p, at) for p, at in audio if p.exists()]

    cmd = ["ffmpeg", "-v", "error", "-y", "-f", "rawvideo", "-pix_fmt", "rgb24",
           "-s", f"{W}x{H}", "-r", str(FPS), "-i", "-"]
    for path, at in audio:
        cmd += ["-ss", str(WAVE if at else 0), "-i", str(path)]
    if audio:
        chains = [f"[{i}:a]adelay={at * 1000}:all=1[a{i}]" for i, (_, at) in enumerate(audio, 1)]
        mix = "".join(f"[a{i}]" for i in range(1, len(audio) + 1))
        total = sum(d for d, _ in parts)
        chains.append(f"{mix}amix=inputs={len(audio)}:normalize=0,apad,atrim=0:{total}[a]")
        cmd += ["-filter_complex", ";".join(chains), "-map", "0:v", "-map", "[a]", "-c:a", "aac"]
    cmd += ["-c:v", "libx264", "-preset", "medium", "-crf", "18", "-pix_fmt", "yuv420p", str(OUT)]

    enc = subprocess.Popen(cmd, stdin=subprocess.PIPE)
    fade = 6
    for dur, frame in parts:
        total = round(dur * FPS)
        for i in range(total):
            img = frame(i / total)
            edge = min(i + 1, total - i)
            if edge < fade:
                img = Image.blend(black, img, edge / fade)
            enc.stdin.write(img.tobytes())
    enc.stdin.close()
    if enc.wait():
        raise SystemExit("ffmpeg falló")
    print(OUT)


if __name__ == "__main__":
    main()
