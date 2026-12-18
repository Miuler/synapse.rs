<!-- Calendario del Gantt: ocultar fines de semana (del tablero) y los feriados (generales de la app) -->
<script lang="ts">
  import { t } from '@shared/lib/i18n';
  import { appSettings } from '@entities/settings';
  import { isIsoDay } from '@shared/lib/holidays';

  interface Props {
    hideWeekends: boolean;
    readOnly: boolean;
    onChange: (hideWeekends: boolean) => void;
  }

  let { hideWeekends, readOnly, onChange }: Props = $props();
  let draft = $state('');
  let holidays = $derived(appSettings.ganttHolidays);

  function add(e: SubmitEvent) {
    e.preventDefault();
    if (!isIsoDay(draft) || holidays.includes(draft)) return;
    appSettings.setGanttHolidays([...holidays, draft]);
    draft = '';
  }
</script>

<details class="calendar">
  <summary>{t('board.gantt.calendar')}</summary>
  <div class="panel">
    <label>
      <input type="checkbox" checked={hideWeekends} disabled={readOnly} onchange={(e) => onChange(e.currentTarget.checked)} />
      {t('board.gantt.hideWeekends')}
    </label>
    <p class="hint">{t('board.gantt.calendarHint')}</p>

    <form onsubmit={add}>
      <input type="date" bind:value={draft} aria-label={t('board.gantt.holidays')} disabled={readOnly} />
      <button type="submit" disabled={readOnly || !isIsoDay(draft)}>{t('board.gantt.addHoliday')}</button>
    </form>
    <ul>
      {#each holidays as day (day)}
        <li>
          {day}
          <button
            type="button"
            disabled={readOnly}
            aria-label={t('board.gantt.removeHoliday', { date: day })}
            onclick={() => appSettings.setGanttHolidays(holidays.filter((d) => d !== day))}>×</button
          >
        </li>
      {:else}
        <li class="none">{t('board.gantt.noHolidays')}</li>
      {/each}
    </ul>
  </div>
</details>

<style>
  .calendar {
    position: relative;
    font-size: 12px;
  }

  summary {
    padding: 2px 10px;
    border: 1px solid var(--border-primary);
    border-radius: 6px;
    cursor: pointer;
    list-style: none;
    color: var(--text-secondary);
  }

  .panel {
    position: absolute;
    top: calc(100% + 4px);
    right: 0;
    z-index: 30;
    width: 260px;
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding: 10px;
    background: var(--bg-primary);
    border: 1px solid var(--border-primary);
    border-radius: 8px;
    box-shadow: var(--modal-shadow);
    color: var(--text-primary);
  }

  label,
  form {
    display: flex;
    align-items: center;
    gap: 6px;
  }

  p,
  ul {
    margin: 0;
  }

  .hint,
  .none {
    color: var(--text-muted);
  }

  ul {
    padding: 0;
    list-style: none;
    max-height: 160px;
    overflow: auto;
  }

  li {
    display: flex;
    justify-content: space-between;
    align-items: center;
    padding: 2px 0;
  }

  input[type='date'] {
    background: var(--bg-secondary);
    color: var(--text-primary);
    border: 1px solid var(--border-primary);
    border-radius: 4px;
    padding: 2px 4px;
  }

  button {
    cursor: pointer;
  }
</style>
