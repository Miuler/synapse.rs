<!--
  Fecha editable con calendario propio: el de WebKitGTK sigue el tema GTK y no se puede estilizar.
  Se escribe como día/mes/año; `value` y `onChange` van en `AAAA-MM-DD`.
-->
<script lang="ts">
  import { Calendar, Popover } from 'bits-ui';
  import { parseDate } from '@internationalized/date';
  import { CalendarDays, ChevronLeft, ChevronRight } from 'lucide-svelte';
  import { i18n, t } from '@shared/lib/i18n';
  import { readDate, showDate } from './date';

  interface Props {
    value: string;
    label: string;
    disabled?: boolean;
    /** Se puede dejar sin fecha: `onChange('')`. */
    clearable?: boolean;
    onChange: (value: string) => void;
  }

  let { value, label, disabled = false, clearable = false, onChange }: Props = $props();

  let open = $state(false);
  let field = $state<HTMLElement | null>(null);
  let chosen = $derived(readDate(value) === value ? parseDate(value) : undefined);

  function typed(input: HTMLInputElement) {
    const next = readDate(input.value);
    if (next) onChange(next);
    else if (clearable && !input.value.trim()) onChange('');
    input.value = showDate(next ?? value);
  }
</script>

<span class="date-field" bind:this={field}>
  <input
    type="text"
    aria-label={label}
    placeholder={t('common.datePlaceholder')}
    {disabled}
    value={showDate(value)}
    onchange={(e) => typed(e.currentTarget)}
  />
  <button type="button" {disabled} title={t('common.openCalendar')} aria-label={t('common.openCalendar')} onclick={() => (open = !open)}>
    <CalendarDays size={13} />
  </button>
</span>

{#if open}
  <Popover.Root bind:open>
    <Popover.Portal>
      <Popover.Content class="date-popup" customAnchor={field} sideOffset={4}>
        <Calendar.Root
          type="single"
          weekStartsOn={1}
          weekdayFormat="short"
          locale={i18n.locale}
          value={chosen}
          onValueChange={(date) => {
            if (!date) return;
            open = false;
            onChange(date.toString());
          }}
        >
          {#snippet children({ months, weekdays })}
            <Calendar.Header class="date-header">
              <Calendar.PrevButton class="date-nav"><ChevronLeft size={14} /></Calendar.PrevButton>
              <Calendar.Heading />
              <Calendar.NextButton class="date-nav"><ChevronRight size={14} /></Calendar.NextButton>
            </Calendar.Header>
            {#each months as month (month.value.toString())}
              <Calendar.Grid class="date-grid">
                <Calendar.GridHead>
                  <Calendar.GridRow>
                    {#each weekdays as day, i (i)}<Calendar.HeadCell>{day}</Calendar.HeadCell>{/each}
                  </Calendar.GridRow>
                </Calendar.GridHead>
                <Calendar.GridBody>
                  {#each month.weeks as week, i (i)}
                    <Calendar.GridRow>
                      {#each week as date (date.toString())}
                        <Calendar.Cell {date} month={month.value}>
                          <Calendar.Day class="date-day" />
                        </Calendar.Cell>
                      {/each}
                    </Calendar.GridRow>
                  {/each}
                </Calendar.GridBody>
              </Calendar.Grid>
            {/each}
          {/snippet}
        </Calendar.Root>
      </Popover.Content>
    </Popover.Portal>
  </Popover.Root>
{/if}

<style>
  .date-field {
    display: inline-flex;
    align-items: center;
    gap: 2px;
    width: 100%;
    min-width: 116px;
  }

  input {
    flex: 1;
    width: 90px;
    min-width: 0;
  }

  button {
    display: inline-flex;
    padding: 3px;
    border: none;
    border-radius: 4px;
    background: transparent;
    color: var(--text-secondary);
    cursor: pointer;
  }

  button:disabled {
    display: none;
  }

  :global(.date-popup) {
    /* Por encima de los diálogos (10001–10002): el calendario se abre también desde ellos */
    z-index: 10003;
    padding: 8px;
    border: 1px solid var(--border-primary);
    border-radius: 8px;
    /* Sólido aunque el tema sea translúcido */
    background: var(--bg-primary);
    backdrop-filter: blur(20px);
    box-shadow: 0 8px 24px rgb(0 0 0 / 0.3);
    color: var(--text-primary);
    font-size: 12px;
  }

  :global(.date-header) {
    display: flex;
    align-items: center;
    justify-content: space-between;
    margin-bottom: 4px;
    font-weight: 600;
  }

  :global(.date-header [data-calendar-heading]::first-letter) {
    text-transform: uppercase;
  }

  :global(.date-nav) {
    display: inline-flex;
    padding: 4px;
    border: none;
    border-radius: 4px;
    background: transparent;
    color: inherit;
    cursor: pointer;
  }

  :global(.date-grid) {
    border-collapse: collapse;
    text-align: center;
  }

  :global(.date-grid th) {
    padding: 2px 4px;
    color: var(--text-muted);
    font-weight: 400;
  }

  :global(.date-grid td) {
    padding: 1px;
  }

  :global(.date-day) {
    display: inline-flex;
    justify-content: center;
    align-items: center;
    width: 28px;
    height: 26px;
    border-radius: 6px;
    cursor: pointer;
  }

  :global(.date-day:hover),
  :global(.date-nav:hover) {
    background: var(--bg-tertiary);
  }

  :global(.date-day[data-outside-month]) {
    color: var(--text-muted);
    opacity: 0.6;
  }

  :global(.date-day[data-today]) {
    box-shadow: inset 0 0 0 1px var(--accent);
  }

  :global(.date-day[data-selected]) {
    background: var(--accent);
    color: white;
  }
</style>
