# Arquitectura de Sincronización y Backend - Synapse RS

## 1. Contexto del Proyecto
* **Motor:** Servidor MCP de alto rendimiento en Rust (`Synapse RS`).
* **Comunicación principal:** gRPC.
* **Despliegue / Almacenamiento:** Cloudflare Workers / R2 (sin telemetría).

---

## 2. Gestión de Usuarios, Autenticación y Estado
* **Tokens:** Al autenticarse, el cliente recibe un token de sesión que identifica al usuario y mapea su directorio/bóveda correspondiente en el almacenamiento.
* **Control de Versiones de Archivos:** Para soportar múltiples clientes por usuario, cada archivo registrado en la base de datos debe incluir un **hash SHA-256**. Esto permite a los clientes verificar rápidamente qué archivos ya poseen localmente y cuáles requieren descarga o actualización.
* **Base de Datos Evaluada (Capa Gratuita):**
  * **Cloudflare D1 (SQLite Serverless):** Integración nativa con Workers. Hasta 5 GB de almacenamiento, 5 millones de lecturas y 100,000 escrituras diarias. Utiliza modo WAL para concurrencia y réplicas de lectura globales.
  * **Neon (Postgres Serverless):** 1 GB de almacenamiento por proyecto y 100 horas de cómputo mensuales (escala a cero).

---

## 3. Estrategia de Sincronización Diferenciada

El sistema divide los datos en dos categorías según su frecuencia de cambio y prioridad:

### A. Notas y Archivos Binarios (Bajo demanda)
* No se descargan automáticamente en cada cambio.
* Se sincronizan únicamente **bajo demanda** cuando el cliente o el agente los solicita explícitamente, validando su estado mediante el hash SHA-256.

### B. Índices de Búsqueda (Tiempo real / Alta prioridad)
* **Motor de búsqueda:** Tantivy (Full-Text Search en Rust).
* **Notificación de cambios:** Se recomienda utilizar conexiones persistentes (**WebSockets** o **Server-Sent Events**) para notificar al instante a los clientes conectados cuando ocurra una actualización en los índices, evitando el *polling* constante.
* **Optimización con Segmentos de Tantivy:**
  * Tantivy no reescribe un único archivo monolítico; divide el índice en **segmentos inmutables**.
  * Al agregar datos, se generan nuevos archivos de segmento pequeños.
  * Periódicamente, Tantivy ejecuta una fusión (*merge*) de segmentos pequeños para limpiar registros eliminados y consolidar el índice.
  * **Impacto en la sincronización:** El backend y los clientes no deben resincronizar el índice completo. Solo deben detectar y transferir los archivos de **segmentos nuevos** y los metadatos actualizados, reduciendo drásticamente el ancho de banda y la latencia.