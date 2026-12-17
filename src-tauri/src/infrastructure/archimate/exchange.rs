//! De un modelo de Archi (`.archimate`) al formato de intercambio de The Open Group, que es lo que
//! `archimate-js` sabe importar. Lleva lo que se ve en los diagramas: posiciones, codos, colores,
//! fuentes, alineación y los textos ya resueltos; las conexiones que el anidamiento ya expresa no
//! se emiten, como hace Archi.

use std::collections::HashMap;
use std::fmt::Write;

use quick_xml::escape::{escape, unescape};
use quick_xml::events::{BytesStart, Event};
use quick_xml::reader::Reader;

#[derive(Debug, serde::Serialize)]
pub struct ExchangeView {
    pub id: String,
    pub name: String,
    /// Carpetas que la contienen.
    pub folder: String,
    /// Figuras dibujadas.
    pub nodes: usize,
}

/// Lo que Archi muestra en sus pestañas de propiedades.
#[derive(Debug, serde::Serialize, PartialEq)]
pub struct Details {
    pub name: String,
    #[serde(rename = "type")]
    pub kind: String,
    pub documentation: String,
    pub properties: Vec<(String, String)>,
}

fn details(node: &Node, kind: &str) -> Details {
    Details {
        name: node.attr("name").to_string(),
        kind: kind.to_string(),
        documentation: node
            .first("documentation")
            .map_or(String::new(), |d| d.text.replace('\r', "")),
        properties: node
            .all("property")
            .map(|p| (p.attr("key").to_string(), p.attr("value").to_string()))
            .collect(),
    }
}

#[derive(Debug, serde::Serialize)]
pub struct ExchangeModel {
    pub views: Vec<ExchangeView>,
    pub xml: String,
    /// Elementos, relaciones y grupos, por identificador.
    pub concepts: HashMap<String, Details>,
    /// Figura o conexión dibujada → concepto que representa.
    pub drawn: HashMap<String, String>,
}

#[derive(Default)]
struct Node {
    tag: String,
    attrs: HashMap<String, String>,
    text: String,
    children: Vec<Node>,
}

impl Node {
    fn attr(&self, name: &str) -> &str {
        self.attrs.get(name).map_or("", String::as_str)
    }
    fn number(&self, name: &str) -> f64 {
        self.attr(name).parse().unwrap_or(0.0)
    }
    fn kind(&self) -> &str {
        self.attr("xsi:type").trim_start_matches("archimate:")
    }
    fn all<'a>(&'a self, tag: &'a str) -> impl Iterator<Item = &'a Node> {
        self.children.iter().filter(move |c| c.tag == tag)
    }
    fn first(&self, tag: &str) -> Option<&Node> {
        self.children.iter().find(|c| c.tag == tag)
    }
    /// Valor de `<feature name=…>`, donde Archi guarda los ajustes añadidos después.
    fn feature(&self, name: &str) -> Option<&str> {
        self.all("feature")
            .find(|f| f.attr("name") == name)
            .map(|f| f.attr("value"))
    }
}

fn open(e: &BytesStart) -> Node {
    let attrs = e
        .attributes()
        .flatten()
        .filter_map(|a| {
            let value = unescape(&a.value).ok()?.into_owned();
            Some((a.key.as_ref().to_string(), value))
        })
        .collect();
    Node {
        tag: e.name().as_ref().to_string(),
        attrs,
        ..Default::default()
    }
}

/// El XML como árbol.
fn tree(xml: &str) -> Result<Node, String> {
    let mut reader = Reader::from_str(xml);
    let mut stack = vec![Node::default()];
    loop {
        match reader.read_event().map_err(|e| e.to_string())? {
            Event::Start(e) => stack.push(open(&e)),
            Event::Empty(e) => {
                let node = open(&e);
                stack.last_mut().ok_or("bad XML")?.children.push(node);
            }
            Event::End(_) => {
                let node = stack.pop().ok_or("bad XML")?;
                stack.last_mut().ok_or("bad XML")?.children.push(node);
            }
            Event::Text(t) => {
                let s: &str = &t;
                stack.last_mut().ok_or("bad XML")?.text.push_str(s);
            }
            Event::CData(t) => {
                let s: &str = &t;
                stack.last_mut().ok_or("bad XML")?.text.push_str(s);
            }
            // Las entidades (`&amp;`, `&#xD;`…) llegan como un evento aparte
            Event::GeneralRef(r) => {
                let name: &str = &r;
                let c = match name {
                    "amp" => '&',
                    "lt" => '<',
                    "gt" => '>',
                    "quot" => '"',
                    "apos" => '\'',
                    _ => r.resolve_char_ref().ok().flatten().unwrap_or(' '),
                };
                stack.last_mut().ok_or("bad XML")?.text.push(c);
            }
            Event::Eof => break,
            _ => {}
        }
    }
    let mut document = stack.pop().ok_or("bad XML")?;
    if !stack.is_empty() {
        return Err("unclosed XML".into());
    }
    document.children.pop().ok_or_else(|| "empty XML".into())
}

#[derive(Clone, Copy)]
struct Bounds {
    x: f64,
    y: f64,
    w: f64,
    h: f64,
}

impl Bounds {
    fn center(&self) -> (f64, f64) {
        (self.x + self.w / 2.0, self.y + self.h / 2.0)
    }
}

/// Lo del modelo que necesita cada vista.
#[derive(Default)]
struct Model<'a> {
    elements: Vec<&'a Node>,
    relations: Vec<&'a Node>,
    views: Vec<(&'a Node, String)>,
    by_id: HashMap<&'a str, &'a Node>,
}

impl<'a> Model<'a> {
    fn walk(&mut self, node: &'a Node, folders: &mut Vec<&'a str>) {
        for child in &node.children {
            if child.tag == "folder" {
                folders.push(child.attr("name"));
                self.walk(child, folders);
                folders.pop();
            } else if child.tag == "element" {
                self.by_id.insert(child.attr("id"), child);
                if child.kind() == "ArchimateDiagramModel" || child.kind() == "SketchModel" {
                    self.views.push((child, folders.join(" / ")));
                } else if child.kind().ends_with("Relationship") {
                    self.relations.push(child);
                } else if !child.kind().ends_with("DiagramModel") {
                    self.elements.push(child);
                }
            }
        }
    }
}

/// Las relaciones que Archi dibuja anidando una figura dentro de otra.
const NESTING: [&str; 6] = [
    "CompositionRelationship",
    "AggregationRelationship",
    "AssignmentRelationship",
    "RealizationRelationship",
    "AccessRelationship",
    "SpecializationRelationship",
];

/// Colores por capa de Archi, para las figuras sin color propio.
fn layer_color(kind: &str) -> &'static str {
    const MOTIVATION: [&str; 10] = [
        "Stakeholder",
        "Driver",
        "Assessment",
        "Goal",
        "Outcome",
        "Principle",
        "Requirement",
        "Constraint",
        "Meaning",
        "Value",
    ];
    let starts = |prefixes: &[&str]| prefixes.iter().any(|p| kind.starts_with(p));
    if MOTIVATION.contains(&kind) {
        "#ccccff"
    } else if ["Resource", "Capability", "ValueStream", "CourseOfAction"].contains(&kind) {
        "#f5deaa"
    } else if starts(&["Business"]) || ["Contract", "Representation", "Product"].contains(&kind) {
        "#ffffb5"
    } else if starts(&["Application"]) || kind == "DataObject" {
        "#b5ffff"
    } else if starts(&[
        "Node",
        "Device",
        "SystemSoftware",
        "Technology",
        "Path",
        "CommunicationNetwork",
        "Artifact",
        "Equipment",
        "Facility",
        "DistributionNetwork",
        "Material",
    ]) {
        "#c9e7b7"
    } else if starts(&[
        "WorkPackage",
        "Deliverable",
        "ImplementationEvent",
        "Gap",
        "Plateau",
    ]) {
        "#ffe0e0"
    } else {
        "#ffffff"
    }
}

fn color(tag: &str, hex: &str, alpha: u8) -> String {
    let part = |i: usize| {
        hex.get(i..i + 2)
            .and_then(|h| u8::from_str_radix(h, 16).ok())
            .unwrap_or(0)
    };
    format!(
        r#"<{tag} r="{}" g="{}" b="{}" a="{alpha}"/>"#,
        part(1),
        part(3),
        part(5)
    )
}

/// `font` de Archi es un `FontData` de SWT: `1|nombre|tamaño|estilo|…`.
fn font(node: &Node) -> String {
    let parts: Vec<&str> = node.attr("font").split('|').collect();
    let text_color = node.attr("fontColor");
    let mut attrs = String::new();
    if let [_, name, size, style, ..] = parts[..] {
        let style = match style {
            "1" => "bold",
            "2" => "italic",
            "3" => "bold italic",
            _ => "plain",
        };
        let size: f64 = size.parse().unwrap_or(9.0);
        let _ = write!(
            attrs,
            r#" name="{}" size="{size}" style="{style}""#,
            escape(name)
        );
    }
    let inner = if text_color.is_empty() {
        String::new()
    } else {
        color("color", text_color, 100)
    };
    if attrs.is_empty() && inner.is_empty() {
        return String::new();
    }
    format!("<font{attrs}>{inner}</font>")
}

/// El texto de una plantilla de Archi (`${name}`, `${property:CLAVE}`…) para un concepto.
fn expand(template: &str, concept: &Node) -> String {
    let mut out = String::new();
    let mut rest = template;
    while let Some(start) = rest.find("${") {
        let Some(end) = rest[start..].find('}') else {
            break;
        };
        out.push_str(&rest[..start]);
        let token = &rest[start + 2..start + end];
        match token.split_once(':') {
            Some(("property", key)) => out.push_str(
                concept
                    .all("property")
                    .find(|p| p.attr("key") == key)
                    .map_or("", |p| p.attr("value")),
            ),
            _ if token == "name" => out.push_str(concept.attr("name")),
            _ if token == "type" => out.push_str(concept.kind()),
            _ if token == "documentation" => {
                out.push_str(concept.first("documentation").map_or("", |d| &d.text))
            }
            _ => {}
        }
        rest = &rest[start + end + 1..];
    }
    out.push_str(rest);
    out.trim().to_string()
}

/// XML de los saltos de línea y caracteres especiales de un texto.
fn text(value: &str) -> String {
    escape(value.replace('\r', "").as_str()).into_owned()
}

/// Una vista mientras se escribe.
#[derive(Default)]
struct View<'a> {
    bounds: HashMap<&'a str, Bounds>,
    parents: HashMap<&'a str, &'a str>,
    connections: Vec<&'a Node>,
    /// Figuras sin concepto que pueden tener otras dentro: se importan como `Grouping`.
    groups: Vec<(String, String)>,
    nodes: usize,
    drawn: Vec<(String, String)>,
    group_details: Vec<(String, Details)>,
}

impl<'a> View<'a> {
    fn node(&mut self, child: &'a Node, origin: (f64, f64), model: &Model<'a>, out: &mut String) {
        let id = child.attr("id");
        let bounds = child.first("bounds");
        let size = |name: &str, default: f64| {
            // -1 o ausente es el tamaño por defecto de Archi
            bounds
                .map(|b| b.number(name))
                .filter(|v| *v > 0.0)
                .unwrap_or(default)
        };
        let at = |name: &str| bounds.map_or(0.0, |b| b.number(name));
        let rect = Bounds {
            x: origin.0 + at("x"),
            y: origin.1 + at("y"),
            w: size("width", 120.0),
            h: size("height", 55.0),
        };
        self.bounds.insert(id, rect);
        self.nodes += 1;
        self.connections.extend(child.all("sourceConnection"));

        let concept = model.by_id.get(child.attr("archimateElement")).copied();
        let note = child.kind() == "Note";
        let group = concept.is_none() && child.kind() == "Group";
        let mut label = String::new();
        let header = if let Some(concept) = concept {
            if let Some(template) = child.feature("labelExpression") {
                label = expand(template, concept);
            }
            format!(
                r#"xsi:type="Element" elementRef="i-{}""#,
                concept.attr("id")
            )
        } else {
            label = child.first("content").map_or_else(
                || {
                    let referenced = model.by_id.get(child.attr("model"));
                    let fallback = referenced.map_or("", |m| m.attr("name"));
                    match child.attr("name") {
                        "" => fallback.to_string(),
                        name => name.to_string(),
                    }
                },
                |content| content.text.clone(),
            );
            if group {
                let group_id = format!("g-{id}");
                self.group_details
                    .push((group_id.clone(), details(child, "Group")));
                self.groups
                    .push((group_id.clone(), std::mem::take(&mut label)));
                format!(r#"xsi:type="Element" elementRef="{group_id}""#)
            } else {
                r#"xsi:type="Label""#.to_string()
            }
        };

        if let Some(concept) = concept {
            self.drawn
                .push((format!("i-{id}"), format!("i-{}", concept.attr("id"))));
        } else if group {
            self.drawn.push((format!("i-{id}"), format!("g-{id}")));
        }

        let horizontal = match child.attr("textAlignment") {
            "1" => "left",
            "4" => "right",
            _ => "center",
        };
        let vertical = match child.attr("textPosition") {
            "1" => "middle",
            "2" => "bottom",
            _ => "top",
        };
        let fill = match child.attr("fillColor") {
            "" => concept.map_or("#ffffff", |c| layer_color(c.kind())),
            own => own,
        };
        let line = if note && child.attr("borderType") == "2" {
            // Las notas sin borde de Archi
            color("lineColor", "#000000", 0)
        } else {
            match child.attr("lineColor") {
                "" => color("lineColor", "#000000", 40),
                own => color("lineColor", own, 100),
            }
        };
        let width = child
            .attr("lineWidth")
            .parse::<u8>()
            .map_or(String::new(), |w| format!(r#" lineWidth="{w}""#));
        let _ = write!(
            out,
            r#"<node {header} identifier="i-{id}" x="{:.0}" y="{:.0}" w="{:.0}" h="{:.0}" am:textAlign="{horizontal}-{vertical}">"#,
            rect.x, rect.y, rect.w, rect.h
        );
        if !label.is_empty() {
            let _ = write!(out, "<label>{}</label>", text(&label));
        }
        let _ = write!(
            out,
            "<style{width}>{line}{}{}</style>",
            color("fillColor", fill, 100),
            font(child)
        );
        for inner in child.all("child") {
            self.parents.insert(inner.attr("id"), id);
            self.node(inner, (rect.x, rect.y), model, out);
        }
        out.push_str("</node>");
    }

    fn connection(&mut self, connection: &'a Node, model: &Model<'a>, out: &mut String) {
        let (source_id, target_id) = (connection.attr("source"), connection.attr("target"));
        let relation = model
            .by_id
            .get(connection.attr("archimateRelationship"))
            .copied();
        let nested = self.parents.get(source_id) == Some(&target_id)
            || self.parents.get(target_id) == Some(&source_id);
        if nested && relation.is_some_and(|r| NESTING.contains(&r.kind())) {
            return;
        }
        // Las que apuntan a otra conexión no tienen centro desde el que calcular los codos
        let (Some(source), Some(target)) = (self.bounds.get(source_id), self.bounds.get(target_id))
        else {
            return;
        };
        let id = connection.attr("id");
        if let Some(r) = relation {
            self.drawn
                .push((format!("i-{id}"), format!("i-{}", r.attr("id"))));
        }
        let header = match relation {
            Some(r) => format!(
                r#"xsi:type="Relationship" relationshipRef="i-{}""#,
                r.attr("id")
            ),
            None => r#"xsi:type="Line""#.to_string(),
        };
        let _ = write!(
            out,
            r#"<connection {header} identifier="i-{id}" source="i-{source_id}" target="i-{target_id}">"#
        );
        if let (Some(template), Some(r)) = (connection.feature("labelExpression"), relation) {
            let label = expand(template, r);
            if !label.is_empty() {
                let _ = write!(out, "<label>{}</label>", text(&label));
            }
        }
        let line = match connection.attr("lineColor") {
            "" => "#000000",
            own => own,
        };
        let width = connection.attr("lineWidth").parse::<u8>().unwrap_or(1);
        let _ = write!(
            out,
            r#"<style lineWidth="{width}">{}{}</style>"#,
            color("lineColor", line, 100),
            font(connection)
        );
        // Cada codo de Archi se mide desde los dos extremos y pesa según su orden
        let bends: Vec<&Node> = connection.all("bendpoint").collect();
        let (from, to) = (source.center(), target.center());
        for (i, bend) in bends.iter().enumerate() {
            let weight = (i + 1) as f64 / (bends.len() + 1) as f64;
            let mix = |a: f64, b: f64| a * (1.0 - weight) + b * weight;
            let x = mix(from.0 + bend.number("startX"), to.0 + bend.number("endX"));
            let y = mix(from.1 + bend.number("startY"), to.1 + bend.number("endY"));
            let _ = write!(out, r#"<bendpoint x="{x:.0}" y="{y:.0}"/>"#);
        }
        out.push_str("</connection>");
    }
}

fn element(out: &mut String, id: &str, kind: &str, name: &str) {
    let _ = write!(
        out,
        r#"<element xsi:type="{kind}" identifier="{id}"><name>{}</name></element>"#,
        text(name)
    );
}

pub fn to_exchange(xml: &str) -> Result<ExchangeModel, String> {
    let root = tree(xml)?;
    if root.tag != "archimate:model" {
        return Err("not an ArchiMate model".into());
    }
    let mut model = Model::default();
    model.walk(&root, &mut Vec::new());

    let mut views = Vec::new();
    let mut diagrams = String::new();
    let mut elements = String::new();
    let mut concepts = HashMap::new();
    let mut drawn = HashMap::new();
    for concept in model.elements.iter().chain(&model.relations) {
        let kind = concept.kind().trim_end_matches("Relationship");
        concepts.insert(format!("i-{}", concept.attr("id")), details(concept, kind));
    }
    for (node, folder) in &model.views {
        let mut view = View::default();
        let id = node.attr("id");
        let _ = write!(
            diagrams,
            r#"<view xsi:type="Diagram" identifier="i-{id}"><name>{}</name>"#,
            text(node.attr("name"))
        );
        for child in node.all("child") {
            view.node(child, (0.0, 0.0), &model, &mut diagrams);
        }
        for connection in std::mem::take(&mut view.connections) {
            view.connection(connection, &model, &mut diagrams);
        }
        diagrams.push_str("</view>");
        for (group_id, name) in &view.groups {
            element(&mut elements, group_id, "Grouping", name);
        }
        views.push(ExchangeView {
            id: format!("i-{id}"),
            name: node.attr("name").to_string(),
            folder: folder.clone(),
            nodes: view.nodes,
        });
        drawn.extend(view.drawn);
        concepts.extend(view.group_details);
    }

    for concept in &model.elements {
        let kind = match concept.kind() {
            "Junction" if concept.attr("type") == "or" => "OrJunction",
            "Junction" => "AndJunction",
            kind => kind,
        };
        let id = format!("i-{}", concept.attr("id"));
        // Archi no rotula las uniones, y archimate-js escribiría "Junction" debajo
        let name = if kind.ends_with("Junction") {
            ""
        } else {
            concept.attr("name")
        };
        element(&mut elements, &id, kind, name);
    }

    let mut relations = String::new();
    for relation in &model.relations {
        let kind = relation.kind().trim_end_matches("Relationship");
        let mut extra = String::new();
        if kind == "Access" {
            // Archi omite el 0, que es escritura
            let access = ["Write", "Read", "Access", "ReadWrite"];
            let index = relation.number("accessType") as usize;
            let _ = write!(
                extra,
                r#" accessType="{}""#,
                access.get(index).unwrap_or(&"Write")
            );
        }
        if relation.attr("directed") == "true" {
            extra.push_str(r#" isDirected="true""#);
        }
        if !relation.attr("strength").is_empty() {
            let _ = write!(
                extra,
                r#" modifier="{}""#,
                escape(relation.attr("strength"))
            );
        }
        let _ = write!(
            relations,
            r#"<relationship xsi:type="{kind}" identifier="i-{}" source="i-{}" target="i-{}"{extra}><name>{}</name></relationship>"#,
            relation.attr("id"),
            relation.attr("source"),
            relation.attr("target"),
            text(relation.attr("name"))
        );
    }

    let xml = format!(
        r#"<?xml version="1.0" encoding="UTF-8"?><model xmlns="http://www.opengroup.org/xsd/archimate/3.0/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xmlns:am="https://archimodel.net/xsd/1.0/" identifier="model"><name>{}</name><elements>{elements}</elements><relationships>{relations}</relationships><views><diagrams>{diagrams}</diagrams></views></model>"#,
        text(root.attr("name"))
    );
    Ok(ExchangeModel {
        views,
        xml,
        concepts,
        drawn,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    const MODEL: &str = r##"<?xml version="1.0"?>
<archimate:model xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xmlns:archimate="http://www.archimatetool.com/archimate" name="M">
  <folder name="Application">
    <element xsi:type="archimate:ApplicationComponent" name="Pagos" id="a">
      <property key="CODE" value="CUS-1"/>
      <documentation>Cobra&#xD;
dos veces</documentation>
    </element>
    <element xsi:type="archimate:ApplicationInterface" name="API" id="b"/>
  </folder>
  <folder name="Relations">
    <element xsi:type="archimate:CompositionRelationship" id="comp" source="a" target="b"/>
    <element xsi:type="archimate:ServingRelationship" id="serve" source="b" target="a"/>
  </folder>
  <folder name="Views">
    <element xsi:type="archimate:ArchimateDiagramModel" name="V" id="v">
      <child xsi:type="archimate:DiagramObject" id="na" archimateElement="a" fillColor="#64f164" font="1|Segoe UI|7.8|1|WINDOWS" fontColor="#ff0000">
        <bounds x="100" y="100" width="200" height="100"/>
        <sourceConnection xsi:type="archimate:Connection" id="c1" source="na" target="nb" archimateRelationship="comp"/>
        <child xsi:type="archimate:DiagramObject" id="nb" archimateElement="b" textAlignment="1" textPosition="1">
          <bounds x="10" y="20" width="100" height="40"/>
        </child>
        <feature name="labelExpression" value="${property:CODE}&#xA;&lt;&lt;${name}>>${property:NONE}"/>
      </child>
      <child xsi:type="archimate:Note" id="n">
        <bounds x="500" y="100"/>
        <content>a &amp; b</content>
        <sourceConnection xsi:type="archimate:Connection" id="c2" source="n" target="na" lineColor="#0000ff">
          <bendpoint startX="0" startY="100" endX="300" endY="100"/>
        </sourceConnection>
      </child>
    </element>
  </folder>
</archimate:model>"##;

    #[test]
    fn convierte_vistas_textos_y_estilos() {
        let model = to_exchange(MODEL).unwrap();
        assert_eq!(model.views.len(), 1);
        assert_eq!(
            (model.views[0].nodes, model.views[0].folder.as_str()),
            (3, "Views")
        );
        let xml = model.xml;
        // Posición absoluta del hijo y alineación
        assert!(xml.contains(
            r#"identifier="i-nb" x="110" y="120" w="100" h="40" am:textAlign="left-middle""#
        ));
        assert!(xml.contains("<label>CUS-1\n&lt;&lt;Pagos&gt;&gt;</label>"));
        assert!(xml.contains(r#"<font name="Segoe UI" size="7.8" style="bold"><color r="255" g="0" b="0" a="100"/></font>"#));
        assert!(xml.contains("<label>a &amp; b</label>"));
    }

    #[test]
    fn oculta_lo_que_el_anidamiento_ya_dice_y_calcula_los_codos() {
        let xml = to_exchange(MODEL).unwrap().xml;
        assert!(!xml.contains(r#"identifier="i-c1""#));
        // Centros (560, 127.5) y (200, 150): el único codo pesa la mitad de cada extremo
        assert!(xml.contains(r#"<bendpoint x="530" y="239"/>"#), "{xml}");
    }

    #[test]
    fn lleva_la_documentacion_y_las_propiedades_de_lo_dibujado() {
        let model = to_exchange(MODEL).unwrap();
        let concept = &model.concepts[&model.drawn["i-na"]];
        assert_eq!(concept.kind, "ApplicationComponent");
        assert_eq!(concept.documentation, "Cobra\ndos veces");
        assert_eq!(concept.properties, [("CODE".into(), "CUS-1".into())]);
    }

    #[test]
    fn rechaza_otro_xml() {
        assert!(to_exchange("<a/>").is_err());
        assert!(to_exchange("<archimate:model>").is_err());
    }
}
