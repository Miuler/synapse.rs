<script lang="ts">
  import { tick, untrack } from 'svelte';
  import { Marked } from 'marked';
  import DOMPurify from 'dompurify';
  import {
    Table,
    Plus,
    Trash2,
    AlignLeft,
    AlignCenter,
    AlignRight,
    Code,
    ChevronDown,
    GripVertical,
  } from 'lucide-svelte';
  import type { TableData, ColumnAlignment } from '../lib/table-parser';
  import { resolveRowSpans } from '@shared/lib/markdown-tables';
  import { t } from '@shared/lib/i18n';

  interface Props {
    initialData: TableData;
    onUpdate?: (data: TableData) => void;
    onSwitchToSource?: () => void;
  }

  let { initialData, onUpdate, onSwitchToSource }: Props = $props();

  let headers = $state<string[]>(untrack(() => [...initialData.headers]));
  let alignments = $state<ColumnAlignment[]>(untrack(() => [...initialData.alignments]));
  let rows = $state<string[][]>(untrack(() => initialData.rows.map((r) => [...r])));
  let headerColSpans = $state<number[]>(untrack(() => initialData.headerColSpans ? [...initialData.headerColSpans] : initialData.headers.map(() => 1)));
  let rowColSpans = $state<number[][]>(untrack(() => initialData.rowColSpans ? initialData.rowColSpans.map((r) => [...r]) : initialData.rows.map((r) => r.map(() => 1))));
  let containerRef = $state<HTMLDivElement | null>(null);
  let isInternalChange = false;
  let colWidths = $state<(number | null)[]>(untrack(() => initialData.headers.map(() => null)));
  let draggedColIndex = $state<number | null>(null);
  let dragOverColIndex = $state<number | null>(null);
  let hasCustomWidths = $derived(colWidths.some((w) => w !== null));

  interface BodyCellMeta {
    colspan: number;
    rowspan: number;
    hidden: boolean;
  }

  let bodyCellMeta = $derived.by<BodyCellMeta[][]>(() => {
    const colCount = headers.length;
    const grid = rows.map((row, rIdx) => {
      const spans = rowColSpans[rIdx];
      const visible: Array<{ text: string; colspan: number; rowspan: number; hidden: boolean; col: number }> = [];
      for (let c = 0; c < colCount; c++) {
        const span = spans ? (spans[c] ?? 1) : 1;
        if (span === 0) continue;
        visible.push({ text: row[c] ?? '', colspan: span, rowspan: 1, hidden: false, col: c });
      }
      return visible;
    });
    resolveRowSpans(grid, colCount);
    return grid.map((visible) => {
      const rowMeta: BodyCellMeta[] = Array.from({ length: colCount }, () => ({ colspan: 0, rowspan: 1, hidden: true }));
      for (const cell of visible) {
        rowMeta[cell.col] = { colspan: cell.colspan, rowspan: cell.rowspan, hidden: cell.hidden };
      }
      return rowMeta;
    });
  });

  $effect(() => {
    const data = initialData;
    if (!isInternalChange) {
      untrack(() => {
        headers = [...data.headers];
        alignments = [...data.alignments];
        rows = data.rows.map((r) => [...r]);
        headerColSpans = data.headerColSpans ? [...data.headerColSpans] : data.headers.map(() => 1);
        rowColSpans = data.rowColSpans ? data.rowColSpans.map((r) => [...r]) : data.rows.map((r) => r.map(() => 1));
        if (colWidths.length !== data.headers.length) {
          colWidths = data.headers.map((_, i) => colWidths[i] ?? null);
        }
      });
    }
  });

  export function setData(data: TableData) {
    if (isInternalChange) return;
    headers = [...data.headers];
    alignments = [...data.alignments];
    rows = data.rows.map((r) => [...r]);
    headerColSpans = data.headerColSpans ? [...data.headerColSpans] : data.headers.map(() => 1);
    rowColSpans = data.rowColSpans ? data.rowColSpans.map((r) => [...r]) : data.rows.map((r) => r.map(() => 1));
  }

  function emitUpdate() {
    isInternalChange = true;
    if (onUpdate) {
      const hSpans = $state.snapshot(headerColSpans);
      const rSpans = $state.snapshot(rowColSpans);
      const hasSpans = hSpans.some((s) => s !== 1) || rSpans.some((r) => r.some((s) => s !== 1));
      onUpdate({
        headers: $state.snapshot(headers),
        alignments: $state.snapshot(alignments),
        rows: $state.snapshot(rows),
        ...(hasSpans ? { headerColSpans: hSpans, rowColSpans: rSpans } : {}),
      });
    }
    setTimeout(() => {
      isInternalChange = false;
    }, 60);
  }

  function updateHeader(index: number, val: string) {
    headers[index] = val;
    emitUpdate();
  }

  function updateCell(rIndex: number, cIndex: number, val: string) {
    if (!rows[rIndex]) return;
    rows[rIndex][cIndex] = val;
    emitUpdate();
  }

  function moveColumn(fromIndex: number, toIndex: number) {
    if (fromIndex === toIndex || fromIndex < 0 || toIndex < 0 || fromIndex >= headers.length || toIndex >= headers.length) return;
    const move = <T>(arr: T[]) => {
      const [item] = arr.splice(fromIndex, 1);
      arr.splice(toIndex, 0, item);
    };
    move(headers);
    move(alignments);
    move(headerColSpans);
    move(colWidths);
    for (let r = 0; r < rows.length; r++) {
      move(rows[r]);
      if (rowColSpans[r]) move(rowColSpans[r]);
    }
    emitUpdate();
  }

  function startResize(e: MouseEvent, colIndex: number) {
    e.preventDefault();
    e.stopPropagation();
    const th = (e.currentTarget as HTMLElement).closest('th');
    if (!th) return;
    const startX = e.clientX;
    const startWidth = th.getBoundingClientRect().width;
    // Fijar anchos actuales de todas las columnas si aún no hay anchos fijos
    if (!hasCustomWidths && containerRef) {
      const ths = containerRef.querySelectorAll('thead th.table-header-cell');
      colWidths = Array.from(ths).map((el) => Math.round(el.getBoundingClientRect().width));
    }

    function onMouseMove(ev: MouseEvent) {
      const nextWidth = Math.max(60, Math.round(startWidth + (ev.clientX - startX)));
      colWidths[colIndex] = nextWidth;
    }

    function onMouseUp() {
      window.removeEventListener('mousemove', onMouseMove);
      window.removeEventListener('mouseup', onMouseUp);
    }

    window.addEventListener('mousemove', onMouseMove);
    window.addEventListener('mouseup', onMouseUp);
  }

  function resetColumnWidth(colIndex: number) {
    colWidths[colIndex] = null;
  }

  function addColumn(afterIndex?: number) {
    const insertIdx = afterIndex !== undefined ? afterIndex + (headerColSpans[afterIndex] || 1) : headers.length;
    headers.splice(insertIdx, 0, `Columna ${headers.length + 1}`);
    alignments.splice(insertIdx, 0, 'none');
    headerColSpans.splice(insertIdx, 0, 1);
    for (let r = 0; r < rows.length; r++) {
      rows[r].splice(insertIdx, 0, '');
      rowColSpans[r].splice(insertIdx, 0, 1);
    }
    emitUpdate();
    focusHeader(insertIdx);
  }

  function removeSpanAt(spans: number[], index: number) {
    const current = spans[index] ?? 1;
    if (current > 1 && index + 1 < spans.length) {
      spans[index + 1] = current - 1;
    } else if (current === 0) {
      for (let i = index - 1; i >= 0; i--) {
        if ((spans[i] ?? 1) > 1) {
          spans[i] = spans[i] - 1;
          break;
        }
      }
    }
    spans.splice(index, 1);
  }

  function deleteColumn(index: number) {
    if (headers.length <= 1) return;
    headers.splice(index, 1);
    alignments.splice(index, 1);
    removeSpanAt(headerColSpans, index);
    for (let r = 0; r < rows.length; r++) {
      rows[r].splice(index, 1);
      removeSpanAt(rowColSpans[r], index);
    }
    emitUpdate();
  }

  function cycleAlignment(colIndex: number) {
    const current = alignments[colIndex] || 'none';
    let next: ColumnAlignment = 'none';
    if (current === 'none') next = 'left';
    else if (current === 'left') next = 'center';
    else if (current === 'center') next = 'right';
    else next = 'none';

    alignments[colIndex] = next;
    emitUpdate();
  }

  function addRow(afterIndex?: number) {
    const insertIdx = afterIndex !== undefined ? afterIndex + 1 : rows.length;
    const newRow = new Array(headers.length).fill('');
    rows.splice(insertIdx, 0, newRow);
    rowColSpans.splice(insertIdx, 0, new Array(headers.length).fill(1));
    emitUpdate();
    focusCell(insertIdx, 0);
  }

  function deleteRow(index: number) {
    rows.splice(index, 1);
    rowColSpans.splice(index, 1);
    emitUpdate();
  }

  const inlineMarked = new Marked({
    breaks: true,
    gfm: true,
    extensions: [
      {
        name: 'highlight',
        level: 'inline',
        start(src: string) {
          return src.indexOf('==');
        },
        tokenizer(src: string) {
          const match = /^==([^=\n]+)==/.exec(src);
          if (!match) return undefined;
          return {
            type: 'highlight',
            raw: match[0],
            text: match[1],
            tokens: this.lexer.inlineTokens(match[1]),
          };
        },
        renderer(token) {
          return `<mark>${this.parser.parseInline(token.tokens ?? [])}</mark>`;
        },
      },
    ],
  });
  let editingCell = $state<{ row: number; col: number } | null>(null);

  function renderCellMarkdown(val: string): string {
    if (!val) return '&nbsp;';
    const html = inlineMarked.parseInline(val) as string;
    return DOMPurify.isSupported ? DOMPurify.sanitize(html) : html;
  }

  function focusCell(r: number, c: number) {
    editingCell = { row: r, col: c };
    tick().then(() => {
      const el = containerRef?.querySelector<HTMLInputElement | HTMLTextAreaElement>(
        `[data-row="${r}"][data-col="${c}"]`
      );
      if (el) {
        el.focus();
        el.select();
      }
    });
  }

  function focusHeader(c: number) {
    tick().then(() => {
      const el = containerRef?.querySelector<HTMLInputElement>(
        `input[data-header="${c}"]`
      );
      if (el) {
        el.focus();
        el.select();
      }
    });
  }

  function handleHeaderKeyDown(e: KeyboardEvent, c: number) {
    if (e.key === 'Enter') {
      e.preventDefault();
      if (rows.length === 0) {
        addRow();
      } else {
        focusCell(0, c);
      }
    } else if (e.key === 'Tab') {
      if (e.shiftKey) {
        if (c > 0) {
          e.preventDefault();
          focusHeader(c - 1);
        }
      } else {
        if (c < headers.length - 1) {
          e.preventDefault();
          focusHeader(c + 1);
        } else if (rows.length > 0) {
          e.preventDefault();
          focusCell(0, 0);
        } else {
          e.preventDefault();
          addRow();
        }
      }
    } else if (e.key === 'ArrowDown') {
      if (rows.length > 0) {
        e.preventDefault();
        focusCell(0, c);
      }
    }
  }

  const toCellDisplay = (val: string) => val.replace(/<br\s*\/?>/gi, '\n');
  const fromCellDisplay = (val: string) => val.replace(/\r?\n/g, '<br>');

  function handleCellKeyDown(e: KeyboardEvent, r: number, c: number) {
    if (e.key === 'Enter') {
      if (e.shiftKey) return; // Shift+Enter inserta salto de línea real (serializado como <br>)
      e.preventDefault();
      if (r < rows.length - 1) {
        focusCell(r + 1, c);
      } else {
        addRow(r);
      }
    } else if (e.key === 'Tab') {
      e.preventDefault();
      if (e.shiftKey) {
        if (c > 0) {
          focusCell(r, c - 1);
        } else if (r > 0) {
          focusCell(r - 1, headers.length - 1);
        } else {
          focusHeader(headers.length - 1);
        }
      } else {
        if (c < headers.length - 1) {
          focusCell(r, c + 1);
        } else if (r < rows.length - 1) {
          focusCell(r + 1, 0);
        } else {
          addRow();
        }
      }
    } else if (e.key === 'ArrowDown') {
      if (r < rows.length - 1) {
        e.preventDefault();
        focusCell(r + 1, c);
      }
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (r > 0) {
        focusCell(r - 1, c);
      } else {
        focusHeader(c);
      }
    }
  }
</script>

<div class="table-card" bind:this={containerRef}>
  <!-- Barra superior de herramientas de tabla -->
  <div class="table-card-header">
    <div class="table-badge">
      {#if onSwitchToSource}
        <button
          type="button"
          class="table-btn table-source-btn"
          onclick={onSwitchToSource}
          title={t('interactiveTable.markdownSourceTitle')}
        >
          <Code size={12} />
          <span>Markdown</span>
        </button>
      {/if}
      <Table size={13} />
      <span>{t('interactiveTable.title')}</span>
      <span class="table-stats-pill">
        {rows.length} {rows.length === 1 ? t('interactiveTable.rowOne') : t('interactiveTable.rowMany')} × {headers.length} {headers.length === 1 ? t('interactiveTable.colOne') : t('interactiveTable.colMany')}
      </span>
    </div>

    <div class="table-actions">
      <button
        type="button"
        class="table-btn"
        onclick={() => addRow()}
        title={t('interactiveTable.addRowTitle')}
      >
        <Plus size={12} />
        <span>{t('interactiveTable.rowBtn')}</span>
      </button>

      <button
        type="button"
        class="table-btn"
        onclick={() => addColumn()}
        title={t('interactiveTable.addColTitle')}
      >
        <Plus size={12} />
        <span>{t('interactiveTable.colBtn')}</span>
      </button>
    </div>
  </div>

  <!-- Contenedor scrollable de la tabla interactiva -->
  <div class="table-scroll-wrapper">
    <table class="interactive-table" class:fixed-layout={hasCustomWidths}>
      <colgroup>
        <col style="width: 44px;" />
        {#each headers as _, colIndex}
          <col style={colWidths[colIndex] !== null ? `width: ${colWidths[colIndex]}px;` : undefined} />
        {/each}
      </colgroup>
      <thead>
        <tr>
          <!-- Esquina superior izquierda / gutter de número -->
          <th class="table-corner-cell">#</th>

          {#each headers as header, colIndex}
            {@const hSpan = headerColSpans[colIndex] ?? 1}
            {#if hSpan > 0}
            <th
              class="table-header-cell"
              class:drag-over={dragOverColIndex === colIndex && draggedColIndex !== colIndex}
              class:dragging={draggedColIndex === colIndex}
              colspan={hSpan > 1 ? hSpan : undefined}
              ondragover={(e) => {
                if (draggedColIndex === null) return;
                e.preventDefault();
                dragOverColIndex = colIndex;
              }}
              ondragleave={() => {
                if (dragOverColIndex === colIndex) dragOverColIndex = null;
              }}
              ondrop={(e) => {
                e.preventDefault();
                if (draggedColIndex !== null && draggedColIndex !== colIndex) {
                  moveColumn(draggedColIndex, colIndex);
                }
                draggedColIndex = null;
                dragOverColIndex = null;
              }}
            >
              <div class="header-content-wrapper">
                <span
                  class="col-drag-handle"
                  draggable="true"
                  role="button"
                  tabindex="-1"
                  title={t('interactiveTable.dragColTitle')}
                  ondragstart={(e) => {
                    draggedColIndex = colIndex;
                    if (e.dataTransfer) {
                      e.dataTransfer.effectAllowed = 'move';
                      e.dataTransfer.setData('text/plain', String(colIndex));
                    }
                  }}
                  ondragend={() => {
                    draggedColIndex = null;
                    dragOverColIndex = null;
                  }}
                >
                  <GripVertical size={12} />
                </span>
                <input
                  type="text"
                  class="table-input header-input"
                  style="text-align: {alignments[colIndex] === 'center' ? 'center' : alignments[colIndex] === 'right' ? 'right' : 'left'};"
                  value={header}
                  title={header}
                  data-header={colIndex}
                  placeholder={t('interactiveTable.colPlaceholder', { n: colIndex + 1 })}
                  oninput={(e) => updateHeader(colIndex, (e.target as HTMLInputElement).value)}
                  onkeydown={(e) => handleHeaderKeyDown(e, colIndex)}
                />

                <div class="header-actions">
                  <!-- Botón de alineación de columna -->
                  <button
                    type="button"
                    class="column-tool-btn"
                    title={t('interactiveTable.alignmentTitle', { align: alignments[colIndex] || t('interactiveTable.alignmentDefault') })}
                    onclick={() => cycleAlignment(colIndex)}
                  >
                    {#if alignments[colIndex] === 'center'}
                      <AlignCenter size={11} />
                    {:else if alignments[colIndex] === 'right'}
                      <AlignRight size={11} />
                    {:else}
                      <AlignLeft size={11} />
                    {/if}
                  </button>

                  <!-- Botón añadir columna después -->
                  <button
                    type="button"
                    class="column-tool-btn"
                    title={t('interactiveTable.insertColTitle')}
                    onclick={() => addColumn(colIndex)}
                  >
                    <Plus size={11} />
                  </button>

                  <!-- Botón eliminar columna -->
                  {#if headers.length > 1}
                    <button
                      type="button"
                      class="column-tool-btn delete-btn"
                      title={t('interactiveTable.deleteColTitle')}
                      onclick={() => deleteColumn(colIndex)}
                    >
                      <Trash2 size={11} />
                    </button>
                  {/if}
                </div>
              </div>
              <!-- Handle para redimensionar ancho de columna -->
              <!-- svelte-ignore a11y_no_static_element_interactions -->
              <div
                class="col-resize-handle"
                title={t('interactiveTable.resizeColTitle')}
                onmousedown={(e) => startResize(e, colIndex)}
                ondblclick={() => resetColumnWidth(colIndex)}
              ></div>
            </th>
            {/if}
          {/each}
        </tr>
      </thead>

      <tbody>
        {#each rows as row, rowIndex}
          <tr class="table-data-row">
            <!-- Gutter de fila: número y acciones de fila -->
            <td class="table-row-gutter">
              <span class="row-number">{rowIndex + 1}</span>
              <div class="row-actions">
                <button
                  type="button"
                  class="row-tool-btn"
                  title={t('interactiveTable.insertRowTitle')}
                  onclick={() => addRow(rowIndex)}
                >
                  <Plus size={10} />
                </button>
                <button
                  type="button"
                  class="row-tool-btn delete-btn"
                  title={t('interactiveTable.deleteRowTitle')}
                  onclick={() => deleteRow(rowIndex)}
                >
                  <Trash2 size={10} />
                </button>
              </div>
            </td>

            {#each headers as _, colIndex}
              {@const meta = bodyCellMeta[rowIndex]?.[colIndex]}
              {#if meta && !meta.hidden}
              {@const cellVal = row[colIndex] ?? ''}
              {@const checkboxMatch = /^\[([ xX])\]$/.exec(cellVal.trim())}
              <td
                class="table-data-cell"
                colspan={meta.colspan > 1 ? meta.colspan : undefined}
                rowspan={meta.rowspan > 1 ? meta.rowspan : undefined}
              >
                {#if checkboxMatch}
                  <div class="table-checkbox-wrap">
                    <input
                      type="checkbox"
                      class="table-checkbox"
                      checked={checkboxMatch[1] !== ' '}
                      onchange={(e) => updateCell(rowIndex, colIndex, e.currentTarget.checked ? '[x]' : '[ ]')}
                    />
                  </div>
                {:else}
                  {@const displayVal = toCellDisplay(cellVal)}
                  {@const isEditing = editingCell?.row === rowIndex && editingCell?.col === colIndex}
                  {#if isEditing}
                    <div class="cell-sizer" data-value={displayVal}>
                      <textarea
                        class="table-input cell-input"
                        style="text-align: {alignments[colIndex] === 'center' ? 'center' : alignments[colIndex] === 'right' ? 'right' : 'left'};"
                        rows={1}
                        value={displayVal}
                        title={displayVal}
                        data-row={rowIndex}
                        data-col={colIndex}
                        placeholder=""
                        oninput={(e) => updateCell(rowIndex, colIndex, fromCellDisplay(e.currentTarget.value))}
                        onblur={() => {
                          if (editingCell?.row === rowIndex && editingCell?.col === colIndex) {
                            editingCell = null;
                          }
                        }}
                        onkeydown={(e) => {
                          if (e.key === 'Escape') {
                            editingCell = null;
                            return;
                          }
                          handleCellKeyDown(e, rowIndex, colIndex);
                        }}
                      ></textarea>
                    </div>
                  {:else}
                    <div
                      class="table-input cell-preview"
                      role="button"
                      tabindex="0"
                      style="text-align: {alignments[colIndex] === 'center' ? 'center' : alignments[colIndex] === 'right' ? 'right' : 'left'};"
                      title={displayVal}
                      onclick={() => focusCell(rowIndex, colIndex)}
                      onkeydown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          focusCell(rowIndex, colIndex);
                        }
                      }}
                    >
                      {@html renderCellMarkdown(displayVal)}
                    </div>
                  {/if}
                {/if}
              </td>
              {/if}
            {/each}
          </tr>
        {/each}
      </tbody>
    </table>
  </div>
</div>

<style>
  .table-checkbox-wrap {
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 4px 8px;
  }
  .table-checkbox {
    cursor: pointer;
    accent-color: var(--accent);
  }
  .table-card {
    display: block;
    margin: 14px 0 18px 0;
    border: 1px solid var(--border-primary, #d0d7de);
    border-radius: 8px;
    overflow: hidden;
    background-color: var(--bg-primary, #ffffff);
    box-shadow: var(--card-shadow, 0 2px 8px rgba(0, 0, 0, 0.04));
    transition: border-color 0.2s ease, box-shadow 0.2s ease;
  }

  .table-card:hover {
    border-color: color-mix(in srgb, var(--accent) 35%, transparent);
    box-shadow: var(--card-shadow-hover, 0 4px 12px rgba(0, 0, 0, 0.06));
  }

  .table-card-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 6px 12px;
    background-color: var(--bg-secondary, #f6f8fa);
    border-bottom: 1px solid var(--border-primary, #d0d7de);
    gap: 8px;
    user-select: none;
  }

  .table-badge {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    font-size: 11.5px;
    font-weight: 600;
    color: var(--text-primary, #1f2328);
  }

  .table-badge :global(svg) {
    color: var(--accent, #0969da);
  }

  .table-stats-pill {
    font-size: 10.5px;
    font-weight: 500;
    padding: 1px 7px;
    border-radius: 999px;
    background-color: color-mix(in srgb, var(--accent) 8%, transparent);
    color: var(--accent, #0969da);
  }

  .table-actions {
    display: inline-flex;
    align-items: center;
    gap: 6px;
  }

  .table-btn {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    font-size: 11px;
    font-weight: 500;
    padding: 3px 8px;
    border-radius: 5px;
    border: 1px solid var(--border-primary, #d0d7de);
    background-color: var(--bg-primary, #ffffff);
    color: var(--text-secondary, #656d76);
    cursor: pointer;
    transition: all 0.15s ease;
  }

  .table-btn:hover {
    color: var(--accent, #0969da);
    border-color: var(--accent, #0969da);
    background-color: color-mix(in srgb, var(--accent) 4%, transparent);
  }

  .table-source-btn:hover {
    color: var(--danger);
    border-color: var(--danger);
    background-color: color-mix(in srgb, var(--danger) 4%, transparent);
  }

  .table-scroll-wrapper {
    overflow-x: auto;
    max-width: 100%;
    background-color: var(--bg-primary, #ffffff);
  }

  .interactive-table {
    width: 100%;
    table-layout: fixed;
    border-collapse: collapse;
    font-family: var(--main-font, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif);
    font-size: 13.5px;
  }

  .table-corner-cell {
    width: 44px;
    min-width: 44px;
    text-align: center;
    font-size: 11px;
    font-weight: 600;
    color: var(--text-secondary, #656d76);
    background-color: var(--bg-secondary, #f6f8fa);
    border: 1px solid var(--border-primary, #d0d7de);
    padding: 6px 4px;
    user-select: none;
  }

  .table-header-cell {
    background-color: var(--bg-secondary, #f6f8fa);
    border: 1px solid var(--border-primary, #d0d7de);
    padding: 2px 4px;
    font-weight: 600;
    position: relative;
    min-width: 60px;
  }

  .interactive-table.fixed-layout {
    table-layout: fixed;
    width: max-content;
  }

  .table-header-cell.dragging {
    opacity: 0.45;
  }

  .table-header-cell.drag-over {
    box-shadow: inset 2px 0 0 0 var(--accent, #0969da);
  }

  .col-drag-handle {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    color: var(--text-muted, #8c959f);
    cursor: grab;
    opacity: 0;
    flex-shrink: 0;
    padding: 2px 0;
    transition: opacity 0.15s ease, color 0.15s ease;
  }

  .table-header-cell:hover .col-drag-handle,
  .table-header-cell:focus-within .col-drag-handle {
    opacity: 1;
  }

  .col-drag-handle:hover {
    color: var(--accent, #0969da);
  }

  .col-drag-handle:active {
    cursor: grabbing;
  }

  .col-resize-handle {
    position: absolute;
    top: 0;
    right: -3px;
    width: 6px;
    height: 100%;
    cursor: col-resize;
    z-index: 2;
  }

  .col-resize-handle:hover,
  .col-resize-handle:active {
    background-color: var(--accent, #0969da);
    opacity: 0.5;
  }

  .header-content-wrapper {
    display: flex;
    align-items: center;
    gap: 4px;
    width: 100%;
  }

  .header-actions {
    display: flex;
    align-items: center;
    gap: 2px;
    opacity: 0;
    transition: opacity 0.15s ease;
  }

  .table-header-cell:hover .header-actions,
  .table-header-cell:focus-within .header-actions {
    opacity: 1;
  }

  .column-tool-btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 18px;
    height: 18px;
    padding: 0;
    border: 1px solid transparent;
    border-radius: 3px;
    background: transparent;
    color: var(--text-secondary, #656d76);
    cursor: pointer;
    transition: all 0.12s ease;
  }

  .column-tool-btn:hover {
    color: var(--accent, #0969da);
    background-color: color-mix(in srgb, var(--accent) 10%, transparent);
    border-color: color-mix(in srgb, var(--accent) 20%, transparent);
  }

  .column-tool-btn.delete-btn:hover {
    color: var(--danger);
    background-color: color-mix(in srgb, var(--danger) 10%, transparent);
    border-color: color-mix(in srgb, var(--danger) 20%, transparent);
  }

  .table-row-gutter {
    width: 44px;
    min-width: 44px;
    text-align: center;
    background-color: var(--bg-secondary, #f6f8fa);
    border: 1px solid var(--border-primary, #d0d7de);
    position: relative;
    user-select: none;
    padding: 2px;
  }

  .row-number {
    font-size: 11px;
    font-weight: 500;
    color: var(--text-secondary, #656d76);
    display: block;
    line-height: 28px;
  }

  .row-actions {
    position: absolute;
    inset: 0;
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 2px;
    background-color: var(--bg-secondary, #f6f8fa);
    opacity: 0;
    transition: opacity 0.15s ease;
  }

  .table-row-gutter:hover .row-actions {
    opacity: 1;
  }

  .row-tool-btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 16px;
    height: 16px;
    padding: 0;
    border: 1px solid transparent;
    border-radius: 3px;
    background: transparent;
    color: var(--text-secondary, #656d76);
    cursor: pointer;
  }

  .row-tool-btn:hover {
    color: var(--accent, #0969da);
    background-color: color-mix(in srgb, var(--accent) 12%, transparent);
  }

  .row-tool-btn.delete-btn:hover {
    color: var(--danger);
    background-color: color-mix(in srgb, var(--danger) 12%, transparent);
  }

  .table-data-row:nth-child(2n) {
    background-color: var(--table-alt-row, rgba(246, 248, 250, 0.5));
  }

  .table-data-row:hover {
    background-color: var(--accent-bg, rgba(9, 105, 218, 0.04));
  }

  .table-data-cell {
    border: 1px solid var(--border-primary, #d0d7de);
    padding: 2px 4px;
    min-width: 60px;
  }

  .table-input {
    width: 100%;
    border: 1px solid transparent;
    border-radius: 4px;
    background: transparent;
    outline: none;
    padding: 5px 8px;
    font-size: 13.5px;
    font-family: inherit;
    color: var(--text-primary, #1f2328);
    transition: background-color 0.15s ease, border-color 0.15s ease, box-shadow 0.15s ease;
    box-sizing: border-box;
  }

  .table-input:hover {
    background-color: var(--hover-bg-subtle, rgba(0, 0, 0, 0.02));
  }

  .table-input:focus {
    background-color: var(--bg-primary, #ffffff);
    border-color: var(--accent, #0969da);
    box-shadow: 0 0 0 2px color-mix(in srgb, var(--accent) 15%, transparent);
  }

  .header-input {
    font-weight: 600;
    min-width: 0;
    text-overflow: ellipsis;
    overflow: hidden;
    white-space: nowrap;
  }

  .cell-sizer {
    display: grid;
    width: 100%;
    min-width: 0;
  }

  .cell-sizer::after,
  .cell-sizer > .cell-input {
    grid-area: 1 / 1;
    width: 100%;
    min-width: 0;
    line-height: 1.4;
    white-space: pre-wrap;
    overflow-wrap: anywhere;
    word-break: break-word;
    box-sizing: border-box;
  }

  .cell-sizer::after {
    content: attr(data-value) ' ';
    visibility: hidden;
    padding: 5px 8px;
    border: 1px solid transparent;
    font-size: 13.5px;
    font-family: inherit;
    pointer-events: none;
  }

  .cell-input {
    display: block;
    height: 100%;
    resize: none;
    overflow: hidden;
  }

  .cell-preview {
    line-height: 1.4;
    white-space: pre-wrap;
    overflow-wrap: anywhere;
    word-break: break-word;
    cursor: text;
    min-height: calc(1.4em + 12px);
  }

  .cell-preview :global(code) {
    font-family: var(--mono-font, ui-monospace, SFMono-Regular, Menlo, monospace);
    font-size: 0.9em;
    padding: 0.1em 0.35em;
    border-radius: 4px;
    background: var(--bg-tertiary, rgba(127, 127, 127, 0.14));
  }

  .cell-preview :global(strong) {
    font-weight: 700;
  }

  .cell-preview :global(mark) {
    background: color-mix(in srgb, var(--accent, #facc15) 28%, #fef08a 55%);
    color: inherit;
    padding: 0 2px;
    border-radius: 3px;
  }

  .cell-preview :global(a) {
    color: var(--accent, #0969da);
    text-decoration: underline;
  }
</style>
