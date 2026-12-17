// Dibuja una vista con el visor de archimate-js, dándole los objetos de su modelo interno
import NavigatedViewer from 'archimate-js/lib/NavigatedViewer';
import ElementFactory from 'archimate-js/lib/features/modeling/ElementFactory';
import ArchimateFactory from 'archimate-js/lib/features/modeling/ArchimateFactory';
import type { ArchiView } from './archi';

/** El visor de la librería trae la fábrica genérica de diagram-js: la de ArchiMate solo la carga su editor. */
export const factories = {
  elementFactory: ['type', ElementFactory],
  archimateFactory: ['type', ArchimateFactory],
};

/** Los colores por capa de Archi, para lo que no tenga uno propio. */
const LAYERS: [RegExp, string][] = [
  [/^(Stakeholder|Driver|Assessment|Goal|Outcome|Principle|Requirement|Constraint|Meaning|Value)$/, '#ccccff'],
  [/^(Resource|Capability|ValueStream|CourseOfAction)$/, '#f5deaa'],
  [/^(Business|Contract$|Representation$|Product$)/, '#ffffb5'],
  [/^(Application|DataObject$)/, '#b5ffff'],
  [/^(Node|Device|SystemSoftware|Technology|Path|CommunicationNetwork|Artifact|Equipment|Facility|DistributionNetwork|Material)/, '#c9e7b7'],
  [/^(WorkPackage|Deliverable|ImplementationEvent|Gap|Plateau)/, '#ffe0e0'],
];

const color = (hex: string) => ({
  r: parseInt(hex.slice(1, 3), 16),
  g: parseInt(hex.slice(3, 5), 16),
  b: parseInt(hex.slice(5, 7), 16),
  a: 100,
});

export async function renderView(viewer: InstanceType<typeof NavigatedViewer>, view: ArchiView) {
  const moddle = viewer.get('moddle');
  const create = (type: string, attrs: object) => moddle.create(`archimate:${type}`, attrs);
  const style = (fill: string, textAlign: string) =>
    create('Style', { textAlign, fillColor: create('FillColor', color(fill)), lineColor: create('LineColor', color('#5c5c5c')) });

  const nodes = new Map(
    view.nodes.map((node) => {
      const note = node.type === 'Label';
      const fill = node.fill ?? LAYERS.find(([types]) => types.test(node.type))?.[1] ?? '#ffffff';
      return [
        node.id,
        create('Node', {
          id: node.id,
          ...(note ? { type: 'Label', label: node.name } : { elementRef: create('BaseElement', { id: `e-${node.id}`, name: node.name }) }),
          x: node.x,
          y: node.y,
          w: node.w,
          h: node.h,
          style: style(fill, note || node.container ? 'left-top' : 'center-middle'),
        }),
      ] as const;
    }),
  );
  // `type` no está en el esquema: la librería lo lee como propiedad suelta
  for (const node of view.nodes) {
    const element = nodes.get(node.id)!.elementRef;
    if (element) element.type = node.type;
  }
  const connections = view.connections.map((c) => {
    const relationshipRef = create('Relationship', { id: `r-${c.id}`, name: c.name });
    Object.assign(relationshipRef, { type: c.type, accessType: c.accessType, isDirected: c.isDirected, modifier: c.modifier });
    return create('Connection', {
      id: c.id,
      ...(c.type !== 'Line' && { relationshipRef }),
      ...(c.type === 'Line' && { type: 'Line' }),
      source: nodes.get(c.source),
      target: nodes.get(c.target),
      style: create('Style', { lineColor: create('LineColor', color('#5c5c5c')), lineWidth: 1 }),
      waypointsNode: create('Waypoints', { waypoints: c.points.map((p) => create('Waypoint', p)) }),
    });
  });

  const drawn = create('View', { id: view.id, name: view.name, viewElements: [...nodes.values(), ...connections] });
  const diagrams = create('Diagrams', { viewsList: [drawn] });
  (viewer as any)._model = create('Model', { views: create('Views', { diagrams }) });
  // Sin argumento abre la primera vista: con un objeto la librería no encuentra ninguna
  await viewer.openView();
  viewer.get('canvas').zoom('fit-viewport', 'auto');
}
