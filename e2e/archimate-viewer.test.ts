// Un modelo de Archi se abre dibujado: figuras, contenido anidado, notas y relaciones.
import { afterAll, beforeAll, expect, it } from 'vitest';
import { startApp, type Session } from './harness';

const model = `<?xml version="1.0" encoding="UTF-8"?>
<archimate:model xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xmlns:archimate="http://www.archimatetool.com/archimate" name="Demo" id="m">
  <folder name="Business" id="f1" type="business">
    <element xsi:type="archimate:BusinessActor" name="Cliente" id="actor"/>
    <element xsi:type="archimate:BusinessProcess" name="Pagar" id="process"/>
  </folder>
  <folder name="Application" id="f2" type="application">
    <element xsi:type="archimate:ApplicationComponent" name="Pasarela" id="app"/>
    <element xsi:type="archimate:DataObject" name="Pago" id="data"><property key="CODE" value="CUS-7"/><documentation>Registro del pago</documentation></element>
  </folder>
  <folder name="Relations" id="f3" type="relations">
    <element xsi:type="archimate:ServingRelationship" id="r1" source="app" target="process"/>
    <element xsi:type="archimate:AccessRelationship" id="r2" source="app" target="data" accessType="1"/>
    <element xsi:type="archimate:AssignmentRelationship" id="r3" source="actor" target="process"/>
    <element xsi:type="archimate:CompositionRelationship" id="r4" source="app" target="data"/>
  </folder>
  <folder name="Views" id="f4" type="diagrams">
    <element xsi:type="archimate:ArchimateDiagramModel" name="Principal" id="v1">
      <child xsi:type="archimate:DiagramObject" id="c1" archimateElement="actor">
        <bounds x="20" y="20" width="120" height="55"/>
        <sourceConnection xsi:type="archimate:Connection" id="k3" source="c1" target="c2" archimateRelationship="r3"/>
      </child>
      <child xsi:type="archimate:DiagramObject" id="c2" archimateElement="process" fillColor="#ffcc00">
        <bounds x="220" y="20" width="-1" height="-1"/>
      </child>
      <child xsi:type="archimate:Group" id="g" name="Plataforma">
        <bounds x="200" y="140" width="340" height="130"/>
        <child xsi:type="archimate:DiagramObject" id="c3" archimateElement="app">
          <bounds x="20" y="40" width="120" height="55"/>
          <sourceConnection xsi:type="archimate:Connection" id="k1" source="c3" target="c2" archimateRelationship="r1"/>
          <sourceConnection xsi:type="archimate:Connection" id="k2" source="c3" target="c4" archimateRelationship="r2">
            <bendpoint startX="80" startY="60" endX="-60" endY="60"/>
          </sourceConnection>
        </child>
        <child xsi:type="archimate:DiagramObject" id="c4" archimateElement="data">
          <bounds x="200" y="40" width="120" height="55"/>
        </child>
      </child>
      <child xsi:type="archimate:Note" id="n">
        <bounds x="20" y="160" width="140" height="60"/>
        <content>Nota de prueba</content>
      </child>
      <child xsi:type="archimate:DiagramObject" id="c5" archimateElement="app" fontColor="#ff0000">
        <bounds x="20" y="300" width="260" height="90"/>
        <sourceConnection xsi:type="archimate:Connection" id="k4" source="c5" target="c6" archimateRelationship="r4"/>
        <child xsi:type="archimate:DiagramObject" id="c6" archimateElement="data">
          <bounds x="10" y="30" width="140" height="45"/>
          <feature name="labelExpression" value="\${property:CODE} - \${name}"/>
        </child>
      </child>
    </element>
  </folder>
</archimate:model>`;

let s: Session;
beforeAll(async () => {
  s = await startApp({ 'demo.archimate': model, 'otra.md': '# Otra' });
  await s.browser.$('.file-tree-item[data-path="demo.archimate"]').waitForExist({ timeout: 30_000 });
  await s.browser.$('.file-tree-item[data-path="demo.archimate"]').click();
}, 120_000);
afterAll(() => s?.close());

it('dibuja todas las figuras y relaciones de la vista', async () => {
  await s.browser.$('.archimate-viewer .djs-element').waitForExist({ timeout: 20_000 });
  await s.browser.pause(1000);
  if (process.env.E2E_SHOTS) await s.browser.saveScreenshot(`${process.env.E2E_SHOTS}/archimate.png`);
  const ids = (await s.browser.execute(() =>
    [...document.querySelectorAll('.archimate-viewer .djs-element[data-element-id]')].map((e) => e.getAttribute('data-element-id')),
  )) as string[];
  for (const id of ['c1', 'c2', 'c3', 'c4', 'c5', 'c6', 'g', 'n', 'k1', 'k2', 'k3']) expect(ids).toContain(`i-${id}`);
  // Lo que el anidamiento ya dice no se dibuja además como línea
  expect(ids).not.toContain('i-k4');
  const text = (await s.browser.execute(() => document.querySelector('.archimate-viewer .djs-container')!.textContent)) as string;
  expect(text).toContain('CUS-7 - Pago');
  expect(text).toContain('Nota de prueba');
  expect(text).toContain('Plataforma');
}, 60_000);

it('muestra la documentación y las propiedades de la figura elegida', async () => {
  await s.browser.$('.archimate-viewer .djs-element[data-element-id="i-c4"] .djs-hit').click();
  const panel = s.browser.$('.archimate-details');
  await panel.waitForExist({ timeout: 10_000 });
  const text = await panel.getText();
  for (const expected of ['Pago', 'DataObject', 'Registro del pago', 'CODE', 'CUS-7']) expect(text).toContain(expected);
  if (process.env.E2E_SHOTS) await s.browser.saveScreenshot(`${process.env.E2E_SHOTS}/archimate-details.png`);
  await panel.$('.resizable-dialog-close').click();
  await panel.waitForExist({ reverse: true, timeout: 10_000 });
}, 60_000);

it('vuelve a dibujar al regresar del XML', async () => {
  await s.browser.$('.archimate-viewer .source-toggle').click();
  await s.browser.$('.archimate-viewer .cm-editor').waitForExist({ timeout: 10_000 });
  await s.browser.$('.archimate-viewer .source-toggle').click();
  await s.browser.$('.archimate-viewer .djs-element[data-element-id="i-c1"]').waitForExist({ timeout: 20_000 });
}, 60_000);

it('conserva el zoom y el desplazamiento al volver a la pestaña', async () => {
  const viewbox = () =>
    s.browser.execute(() => document.querySelector('.archimate-viewer .djs-container .viewport')!.getAttribute('transform')) as Promise<string>;
  await s.browser.$('.archimate-viewer .djs-element[data-element-id="i-c1"]').waitForExist({ timeout: 20_000 });
  await s.browser.pause(500);
  const fitted = await viewbox();
  // Acerca con la rueda y Ctrl, como el usuario
  await s.browser.execute(() => {
    const el = document.querySelector('.archimate-viewer .djs-container')!;
    for (let i = 0; i < 3; i++) el.dispatchEvent(new WheelEvent('wheel', { deltaY: -120, ctrlKey: true, clientX: 300, clientY: 200, bubbles: true }));
  });
  await s.browser.pause(500);
  const zoomed = await viewbox();
  expect(zoomed).not.toBe(fitted);
  await s.browser.$('.file-tree-item[data-path="otra.md"]').click();
  await s.browser.$('.tab-title-container.active[data-path="otra.md"]').waitForExist({ timeout: 10_000 });
  await s.browser.pause(500);
  await s.browser.$('.tab-title-container[data-path="demo.archimate"]').click();
  await s.browser.$('.tab-title-container.active[data-path="demo.archimate"]').waitForExist({ timeout: 10_000 });
  await s.browser.pause(1000);
  expect(await viewbox()).toBe(zoomed);
}, 60_000);
