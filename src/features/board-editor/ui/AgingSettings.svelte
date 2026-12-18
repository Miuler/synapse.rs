<!-- La leyenda de los colores de urgencia y, al pulsarla, los días del tablero -->
<script lang="ts">
  import { t } from '@shared/lib/i18n';
    import { validAging, type Aging } from '../model/urgency';

  interface Props {
    aging: Aging;
    /** El tablero guarda fechas: hay marcas moradas que explicar. */
    withDue: boolean;
    readOnly: boolean;
    onChange: (aging: Aging) => void;
  }

  let { aging, withDue, readOnly, onChange }: Props = $props();

  function change(input: HTMLInputElement, key: keyof Aging) {
    const next = { ...aging, [key]: input.valueAsNumber };
    const valid = validAging(next.from, next.to);
    if (valid) onChange(valid);
    else input.value = String(aging[key]);
  }
</script>

<details class="aging">
  <summary title={t('board.urgency.settings')}>
    <span class="swatch"></span>
    {aging.from}–{aging.to} d
  </summary>
  <div class="panel">
    <span class="swatch wide"></span>
    <p>{t('board.urgency.legend')}</p>
    <label>
      {t('board.urgency.from')}
      <input type="number" min="0" disabled={readOnly} value={aging.from} onchange={(e) => change(e.currentTarget, 'from')} />
    </label>
    <label>
      {t('board.urgency.to')}
      <input type="number" min="1" disabled={readOnly} value={aging.to} onchange={(e) => change(e.currentTarget, 'to')} />
    </label>
    {#if withDue}
      <p><span class="purple"></span> {t('board.urgency.purple')}</p>
    {/if}
  </div>
</details>

<style>
  .aging {
    position: relative;
    font-size: 12px;
  }

  summary {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 4px 8px;
    border: 1px solid var(--border-primary);
    border-radius: 6px;
    cursor: pointer;
    list-style: none;
    color: var(--text-secondary);
  }

  .swatch {
    width: 28px;
    height: 8px;
    border-radius: 4px;
    background: linear-gradient(to right, var(--bg-tertiary), #ef4444);
  }

  .swatch.wide {
    width: 100%;
  }

  .panel {
    position: absolute;
    top: calc(100% + 4px);
    right: 0;
    z-index: 30;
    width: 230px;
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

  p {
    margin: 0;
  }

  label {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 8px;
  }

  input {
    width: 70px;
    background: var(--bg-secondary);
    color: var(--text-primary);
    border: 1px solid var(--border-primary);
    border-radius: 4px;
    padding: 2px 4px;
  }

  .purple {
    display: inline-block;
    width: 4px;
    height: 12px;
    vertical-align: middle;
    background: #a855f7;
  }
</style>
