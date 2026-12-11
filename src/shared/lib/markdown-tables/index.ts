import type { MarkedExtension, Renderer, Tokenizer, Tokens } from 'marked';

export interface ParsedSpanCell {
  text: string;
  /** Si el texto original era exactamente `\^` (escape literal de `^`, no fusiona hacia arriba). */
  escapedCaret: boolean;
  colspan: number;
}

export interface SpanTableCell extends Tokens.TableCell {
  colspan?: number;
  rowspan?: number;
  hidden?: boolean;
  /** Uso interno durante la resolución de rowspan. */
  _escapedCaret?: boolean;
  _col?: number;
}

/**
 * Divide una fila de tabla Markdown en celdas respetando:
 * - `colspan` estilo MultiMarkdown: barras consecutivas sin espacios tras la celda (`||` = 2, `|||` = 3...).
 * - Celdas vacías estándar: al menos un espacio entre barras (`| |`).
 * - Escapes `\|` y código en línea `` `...` `` (no dividen celdas ni cuentan como `colspan`).
 *
 * Si se indica `expectedCols`, ajusta el total visual de columnas (recorta exceso o rellena con celdas vacías).
 */
export function parseSpanRow(rowStr: string, expectedCols?: number): ParsedSpanCell[] {
  let str = rowStr.trim();
  if (str.startsWith('|')) {
    str = str.slice(1);
  }

  const cells: ParsedSpanCell[] = [];
  let i = 0;
  const len = str.length;

  while (i < len) {
    let segment = '';
    while (i < len) {
      const ch = str[i];
      if (ch === '\\' && i + 1 < len) {
        segment += ch + str[i + 1];
        i += 2;
        continue;
      }
      if (ch === '`') {
        let ticks = 0;
        while (i + ticks < len && str[i + ticks] === '`') ticks++;
        const open = str.slice(i, i + ticks);
        const closeIdx = str.indexOf(open, i + ticks);
        if (closeIdx !== -1) {
          segment += str.slice(i, closeIdx + ticks);
          i = closeIdx + ticks;
          continue;
        }
        segment += open;
        i += ticks;
        continue;
      }
      if (ch === '|') {
        break;
      }
      segment += ch;
      i++;
    }

    let span = 1;
    if (i < len && str[i] === '|') {
      let pipes = 0;
      while (i + pipes < len && str[i + pipes] === '|') pipes++;
      i += pipes;
      // Si el segmento está completamente vacío al inicio (p. ej. `|| a |`), el primer pipe cierra la celda vacía
      // y los restantes actúan como colspan; en la práctica `span = pipes`.
      span = pipes;
    }

    const trimmed = segment.trim();
    const escapedCaret = trimmed === '\\^';
    const text = escapedCaret ? '^' : trimmed.replace(/\\\|/g, '|');
    cells.push({ text, escapedCaret, colspan: span });
  }

  if (cells.length === 0) {
    cells.push({ text: '', escapedCaret: false, colspan: 1 });
  }

  if (expectedCols !== undefined && expectedCols > 0) {
    const normalized: ParsedSpanCell[] = [];
    let total = 0;
    for (const cell of cells) {
      if (total >= expectedCols) break;
      const remaining = expectedCols - total;
      const colspan = Math.min(cell.colspan, remaining);
      normalized.push({ ...cell, colspan });
      total += colspan;
    }
    while (total < expectedCols) {
      normalized.push({ text: '', escapedCaret: false, colspan: 1 });
      total += 1;
    }
    return normalized;
  }

  return cells;
}

/**
 * Resuelve fusiones verticales (`rowspan`) sobre una matriz de filas del cuerpo donde las celdas
 * con contenido exacto `^` (y no escapado como `\^`) se fusionan con la celda inmediatamente superior.
 *
 * Soporta bloques 2×2 tanto en forma `| ^ ||` como repitiendo `| ^ | ^ |`.
 */
export function resolveRowSpans<T extends { text: string; colspan?: number; rowspan?: number; hidden?: boolean; _escapedCaret?: boolean; _col?: number }>(
  rows: T[][],
  colCount: number,
): void {
  const activeAnchors: (T | null)[] = new Array(colCount).fill(null);

  for (const row of rows) {
    let col = 0;
    let idx = 0;

    while (idx < row.length) {
      const cell = row[idx];
      const span = cell.colspan ?? 1;
      cell._col = col;
      cell.rowspan = 1;

      const isCaret = cell.text.trim() === '^' && !cell._escapedCaret;
      const anchor = col < colCount ? activeAnchors[col] : null;

      if (isCaret && anchor && anchor._col === col) {
        const anchorSpan = anchor.colspan ?? 1;

        if (anchorSpan === span) {
          // Caso estándar (`| ^ |` bajo `| A |` o `| ^ ||` bajo `| A ||`)
          anchor.rowspan = (anchor.rowspan ?? 1) + 1;
          cell.hidden = true;
          col += span;
          idx += 1;
          continue;
        }

        if (span < anchorSpan) {
          // Caso alternativo 2×2 (`| ^ | ^ |` bajo `| A ||`): verificar si las celdas contiguas son `^` y cubren exacto `anchorSpan`
          let covered = span;
          let lookahead = idx + 1;
          while (covered < anchorSpan && lookahead < row.length) {
            const next = row[lookahead];
            if (next.text.trim() !== '^' || next._escapedCaret) break;
            covered += next.colspan ?? 1;
            lookahead += 1;
          }
          if (covered === anchorSpan) {
            anchor.rowspan = (anchor.rowspan ?? 1) + 1;
            for (let k = idx; k < lookahead; k++) {
              row[k].hidden = true;
            }
            col += covered;
            idx = lookahead;
            continue;
          }
        }
      }

      // Celda normal o `^` sin celda superior compatible (se mantiene como literal)
      for (let c = col; c < col + span && c < colCount; c++) {
        activeAnchors[c] = cell;
      }
      col += span;
      idx += 1;
    }
  }
}

/** Genera atributos HTML de alineación y fusión (`align`, `colspan`, `rowspan`) para una celda. */
export function tableCellAttrs(cell: Pick<SpanTableCell, 'align' | 'colspan' | 'rowspan'>): string {
  const parts: string[] = [];
  if (cell.align) parts.push(`align="${cell.align}"`);
  if (cell.colspan && cell.colspan > 1) parts.push(`colspan="${cell.colspan}"`);
  if (cell.rowspan && cell.rowspan > 1) parts.push(`rowspan="${cell.rowspan}"`);
  return parts.length > 0 ? ` ${parts.join(' ')}` : '';
}

/**
 * Extensión de `marked` que añade soporte para tablas Markdown con `colspan` (`||`, `|||`, ...)
 * y `rowspan` (`^`), preservando compatibilidad con renderizadores personalizados de `tablecell`.
 */
export function tableSpanExtension(): MarkedExtension {
  return {
    tokenizer: {
      table(this: Tokenizer, src: string): Tokens.Table | undefined {
        const cap = this.rules.block.table.exec(src);
        if (!cap || !this.rules.other.tableDelimiter.test(cap[2])) return undefined;

        const alignRaw = cap[2].replace(this.rules.other.tableAlignChars, '').split('|');
        const colCount = alignRaw.length;
        const headerParsed = parseSpanRow(cap[1]);
        const headerVisualCols = headerParsed.reduce((sum, c) => sum + c.colspan, 0);

        if (headerVisualCols !== colCount) return undefined;

        const align: Array<'center' | 'left' | 'right' | null> = alignRaw.map((cell: string) => {
          if (this.rules.other.tableAlignRight.test(cell)) return 'right';
          if (this.rules.other.tableAlignCenter.test(cell)) return 'center';
          if (this.rules.other.tableAlignLeft.test(cell)) return 'left';
          return null;
        });

        let headerCol = 0;
        const header: SpanTableCell[] = headerParsed.map((cell) => {
          const cellAlign = align[headerCol] ?? null;
          headerCol += cell.colspan;
          return {
            text: cell.text,
            tokens: this.lexer.inline(cell.text),
            header: true,
            align: cellAlign,
            colspan: cell.colspan,
            rowspan: 1,
          };
        });

        const bodyLines = this.rules.other.tableContent.test(cap[3] ?? '')
          ? cap[3].replace(this.rules.other.tableRowBlankLine, '').split('\n')
          : [];

        const rows: SpanTableCell[][] = bodyLines.map((line: string) => {
          const parsedCells = parseSpanRow(line, colCount);
          let col = 0;
          return parsedCells.map((cell) => {
            const cellAlign = align[col] ?? null;
            col += cell.colspan;
            return {
              text: cell.text,
              tokens: this.lexer.inline(cell.text),
              header: false,
              align: cellAlign,
              colspan: cell.colspan,
              rowspan: 1,
              _escapedCaret: cell.escapedCaret,
            };
          });
        });

        resolveRowSpans(rows, colCount);

        return {
          type: 'table',
          raw: cap[0].replace(/\n+$/, ''),
          align,
          header,
          rows,
        };
      },
    },
    renderer: {
      table(this: Renderer, token: Tokens.Table): string {
        let headerHtml = '';
        let cellHtml = '';
        for (const cell of token.header as SpanTableCell[]) {
          if (cell.hidden) continue;
          cellHtml += this.tablecell(cell);
        }
        headerHtml += this.tablerow({ text: cellHtml });

        let bodyHtml = '';
        for (const row of token.rows as SpanTableCell[][]) {
          let rowHtml = '';
          for (const cell of row) {
            if (cell.hidden) continue;
            rowHtml += this.tablecell(cell);
          }
          bodyHtml += this.tablerow({ text: rowHtml });
        }

        const body = bodyHtml ? `<tbody>${bodyHtml}</tbody>` : '';
        return `<table>\n<thead>\n${headerHtml}</thead>\n${body}</table>\n`;
      },
      tablecell(this: Renderer, token: Tokens.TableCell): string {
        const spanToken = token as SpanTableCell;
        if (spanToken.hidden) return '';
        const content = this.parser.parseInline(spanToken.tokens);
        const tag = spanToken.header ? 'th' : 'td';
        return `<${tag}${tableCellAttrs(spanToken)}>${content}</${tag}>\n`;
      },
    },
  };
}
