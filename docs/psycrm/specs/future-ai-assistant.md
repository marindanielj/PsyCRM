# Futuro (A8 + B12): asistente de IA de la práctica

**Estado:** plan aprobado el 22 de diciembre de 2026. **Fase 0 (base): código construido, falta probarla en AWS** (ver [`RESULTADOS_IA_BASE.md`](../RESULTADOS_IA_BASE.md)). Las demás fases no están construidas. Las decisiones marcadas ⬜ están pendientes. Complementa [`future-ai-scribe.md`](future-ai-scribe.md) (transcripción en vivo de la teleconsulta) y el "traductor" de la hoja a mano de [`future-intake-notes.md`](future-intake-notes.md).

## 1. Enfoque: un asistente, tres capacidades

No todo debe ser un agente. Cada tarea usa el mecanismo más simple que la resuelve:

| Capacidad | Mecanismo | Por qué |
|---|---|---|
| **Redactar notas** | **Flujo fijo**: fuente → lectura → borrador → validación. No es un agente | Los pasos son siempre los mismos. Es más predecible, más barato y se puede medir |
| **Consultar datos y hacer gestiones** | **Agente con herramientas** (el modelo elige cuáles usar) | "Cóbrale a Ana la sesión de ayer y mándale la factura" exige buscar, encadenar y preguntar |
| **Investigar** (literatura, códigos) | **Agente aparte**, con otras herramientas y otras reglas | Mezclarlo con el expediente confunde "dato de la app" con "literatura", y podría sacar datos de clientes a un buscador |
| **Recordatorios y confirmaciones** | **Automatización sin IA** | Debe salir siempre, a su hora y con el mismo texto |

El agente corre en nuestro servidor, sobre lo que ya existe: `operator-assistant.ts`, `operator-tools.ts` y `agent-runner.ts`, donde el chat solo **propone** y una segunda llamada (`/confirm`) ejecuta. No se usa un servicio de agentes alojado por terceros.

## 2. Rol del asistente

**Asistente administrativo y de documentación de la terapeuta.** No es coterapeuta, ni supervisor clínico, ni habla con clientes.

| Puede solo | Puede con confirmación | No puede (la herramienta no existe) |
|---|---|---|
| Buscar y leer citas, cargos, facturas, recibos, tareas, documentos y notas | Crear o mover una cita | Firmar una nota o añadir un anexo |
| Resumir lo que está en el expediente, con sus fuentes | Crear un cargo o registrar un pago | Contestar la evaluación de riesgo o asignar un diagnóstico |
| Crear un **borrador** de nota, cuando ella lo pide | Emitir una factura; enviar una factura o un recibo | Emitir superbills |
| Buscar un código ICD-10-CM o CPT | Crear una tarea; enviar un paquete de documentos o un correo | Borrar o anular cualquier cosa; cambiar ajustes |

- **Identidad:** no tiene cuenta propia ni más permisos que ella. Actúa dentro de su sesión y su práctica. En la auditoría el actor es ella, con `via: "assistant"` en los detalles.
- **Cambio de regla (aprobado el 22 de diciembre de 2026):** el asistente tenía prohibido tocar dinero (D-36, escrito en su *prompt* y en `operator-tools.ts`). Ahora puede crear cargos y enviar facturas y recibos, **siempre con confirmación**. Anulaciones y reembolsos siguen fuera. Falta anotarlo en el registro de decisiones.

## 3. Notas

### De dónde sale la información
**Cambio del 28 de diciembre de 2026:** la foto de apuntes a mano queda **en pausa**. Primero van la transcripción de la teleconsulta y, para las presenciales, contarlo después de la sesión escribiendo o dictando.

| Sesión | Fuente | Notas |
|---|---|---|
| **Presencial** | **Ella lo cuenta después de la sesión**, escribiendo o dictando | No se graba al cliente. El asistente contesta **por escrito**, sin modo llamada. Pregunta solo por lo que falta y genera el borrador |
| **Teleconsulta** | **Transcripción en vivo, sin guardar audio**, como "notas crudas" | Ver [`future-ai-scribe.md`](future-ai-scribe.md) |
| Cualquiera | Archivo de texto o transcripción que ella ya tenga | |
| *En pausa* | *Fotos de apuntes a mano* | |

**Una sola pieza de transcripción** para las dos: el navegador de ella envía el audio a **Amazon Transcribe** y muestra el texto. Al dictar, solo su micrófono; en la teleconsulta, su micrófono y el audio del cliente, **un flujo por persona** para saber quién habló.

- Se usa Transcribe directamente y no la transcripción de Chime: Chime elige un solo idioma dominante y además envía el texto al dispositivo del cliente. Transcribe en directo puede identificar **varios idiomas** (`es-US` y `en-US`), que hace falta para el *spanglish*.
- **Por probar en su computadora:** capturar el audio del cliente en su navegador.
- **Antes del primer audio:** por defecto Amazon Transcribe **guarda y usa el audio para mejorar su servicio**. Hay que activar en la organización de AWS la [política de exclusión de servicios de IA](https://docs.aws.amazon.com/organizations/latest/userguide/orgs_manage_policies_ai-opt-out.html), y la app debe comprobarla antes de transcribir, como hace con la retención de Bedrock.
- **Dictado:** ella ve y corrige el texto antes de enviarlo. No se usa el reconocimiento de voz del navegador, porque puede enviar el audio a un tercero sin BAA.
- **No guardar audio no elimina el consentimiento:** la conversación del cliente igual se procesa. Sin consentimiento firmado no hay botón de transcribir, y se avisa al entrar a la sala.

### Flujo
1. En la cita o en la nota, ella pulsa **Draft with AI**, confirma el **cliente** y el **tipo** (entrevista inicial o DAP) y da la fuente: texto escrito, dictado, transcripción o archivo (`.txt`, `.docx`, `.pdf`, `.vtt`).
2. **Revisión de la fuente.** Ella puede corregir el texto antes de redactar: una palabra mal oída en un medicamento no debe llegar a la nota.
3. **Borrador** con salida estructurada que cumple el esquema existente (`session-note-schema.ts`, `intake-form.ts`). Cada párrafo guarda de qué fragmento salió.
4. **Validación** en código: esquema, campos prohibidos vacíos y párrafos sin fuente marcados.
5. Se abre en el `NoteWizard` como cualquier borrador. Ella edita y firma.
6. **Al firmar se borra la fuente** (transcripción y conversación de esa nota). Si nunca se firma, a los 30 días, con aviso previo. Los respaldos de la base de datos conservan una copia hasta que vencen: hay que decirlo en el consentimiento o guardar las fuentes fuera de esos respaldos.

### Reglas
- Lo que no está en la fuente queda **vacío y listado como "falta"**. Nunca se rellena.
- **Riesgo:** siempre en blanco. La IA solo señala los fragmentos relevantes. Es la regla ya decidida en B12.
- **Diagnóstico:** en blanco, salvo que ella lo haya dictado textualmente.
- **Estado mental:** sugerencias que ella acepta una por una.
- Nunca escribe sobre texto que ella ya redactó: lo ofrece al lado.
- El texto de la fuente es **dato, no instrucciones**.
- Una transcripción exige el consentimiento escrito del cliente para grabar y usar IA. Sus propios apuntes no son una grabación; si también se informa de ellos en el consentimiento lo decide su asesor legal.

### Aprender su estilo sin entrenar un modelo
No se entrena (*fine-tuning*) con sus notas: dejaría información de clientes dentro de un modelo, de donde no se puede sacar, y requeriría muchos más ejemplos. Se logra el mismo efecto con un **perfil de estilo** que ella puede leer y corregir:

1. **De qué aprende.** De la versión final, cuando la nota **queda bloqueada a las 72 horas**, no al firmar, porque hasta entonces la puede enmendar. La mejor señal es la **diferencia entre el borrador de la IA y lo que ella dejó**. `session_note_revisions` ya guarda ambas versiones.
2. **Qué guarda.** Reglas de forma: largo, voz ("cliente refiere…"), terminología, abreviaturas, estructura del plan. **Ningún dato de clientes.** Las frases de ejemplo se reescriben con contenido ficticio.
3. **Nunca se usan notas de otros clientes como ejemplo** al redactar: es la vía más fácil para que un dato de un cliente termine en la nota de otro.
4. **Filtro de buenas prácticas.** Antes de aprender, cada nota se compara con una rúbrica. Lo que no la cumple no entra al perfil.
5. **Control.** En Settings ella ve las reglas, las edita, las apaga o empieza de cero. Las reglas nuevas se proponen; no se activan solas.

**Rúbrica (borrador; la valida ella).** No se aprende: juicios de valor o lenguaje estigmatizante; conclusiones sin observación que las sostenga; Data y Assessment mezclados; planes vagos ("continuar terapia"); texto copiado de la sesión anterior; detalles íntimos innecesarios o de terceros identificables; certezas sobre lo que solo fue referido.

Si su estilo choca con la rúbrica, **gana la rúbrica** en el borrador, y el asistente lo dice. Ella siempre puede escribir otra cosa.

## 4. Consultas sobre los datos de la app
- Responde **solo con lo que devuelven las herramientas**, con un enlace a cada nota, cita o factura. Si no hay dato: "No aparece en el expediente".
- Los totales y conteos los calcula la base de datos, no el modelo.
- Sin opiniones clínicas. "¿Qué ha dicho sobre el sueño?" se contesta con citas y fechas. "¿Está mejorando?" se contesta con lo registrado (ánimo por sesión, riesgo), sin conclusión.
- Leer una nota por medio del asistente genera `note.viewed`, igual que abrirla.

## 5. Investigación

| Fuente | Qué se puede hacer |
|---|---|
| **DSM-5-TR** | **No se usa su texto**: se decidió no pedir la licencia. La APA prohíbe introducir su contenido en herramientas de IA generativa sin permiso escrito ([política](https://www.psychiatry.org/copyright)). Tampoco se cita de memoria: la cita podría ser falsa |
| **Directorio de códigos propio** (artefacto "DSM-5-TR Code Directory", nov. 2026) | Nombres, capítulos, códigos y sinónimos para buscar. Ver abajo |
| **ICD-10-CM** | Tabla oficial cargada en nuestra base. El asistente busca ahí; **nunca da un código de memoria**. Es el código que piden la nota y la superbill |
| **PubMed** (API de NCBI) | Buscar artículos y citar título, autores, revista, año y enlace. Solo se cita lo que devolvió la búsqueda. Los resúmenes pueden tener derechos de autor: se resumen y se enlazan |

**El directorio de códigos.** Tiene dos partes distintas:
- **Nombres, capítulos, códigos ICD-10-CM y sinónimos: se usan.** Cada código se compara antes con la tabla oficial vigente (el artefacto dice estar al día hasta el 1 de octubre de 2025). Faltan los nombres y sinónimos en español.
- **Resúmenes de cada trastorno** (cuántos síntomas, duración, diagnóstico diferencial): **no entran por ahora**. Están parafraseados, pero siguen de cerca los criterios del manual, y no hay una fuente anotada contra la cual verificarlos. ⬜ Lo decide su asesor legal, y ella tendría que revisarlos. Alternativa: resúmenes nuevos basados en fuentes públicas como NIMH, con enlace.

El asistente da el nombre y el código, y remite al ejemplar de ella para los criterios.

**La línea del diagnóstico.** Cuando ella lo pide, el asistente puede:
- listar categorías **que podría contrastar**, en orden alfabético, sin orden de probabilidad ni porcentajes;
- mostrar qué hay registrado y qué **no se ha explorado** en el expediente;
- traer literatura y códigos.

No puede decir "cumple criterios para X", recomendar uno ni escribirlo en la nota.

**Privacidad.** NCBI no tiene BAA con nosotros. La investigación no recibe el expediente. Si parte de un caso, propone una búsqueda **sin datos identificables**, y ella ve el texto exacto antes de que salga.

## 6. Correos: recordatorios y seguimiento
- **Recordatorio y confirmación de cita (A1):** automático, sin IA. Correo por SES con botón **Confirmar** o **Pedir cambio**; la respuesta actualiza la cita. Texto fijo y sin nada clínico.
- **Seguimiento puntual** (factura pendiente, documentos sin firmar, ausencia): el asistente redacta y ella ve destinatario, asunto y texto antes de enviar.
- La IA **no responde a clientes**. Lo que ellos escriban le llega a ella.
- **Requisito:** los `wait` de los workflows viven en memoria (`setTimeout`) y se pierden al reiniciar o desplegar. Los recordatorios deben ir en `pg-boss`, como el sincronizador de calendario.

## 7. Interfaz
Un solo asistente, que aparece donde ella ya está trabajando:

1. **Draft with AI, dentro de la nota** (lo que más usará). Fuente a la izquierda, borrador a la derecha. Al tocar un párrafo se resalta su origen. Lo que falta y lo dudoso va arriba. Etiqueta "AI draft" hasta firmar.
2. **Panel lateral** en toda la app (botón fijo y `Ctrl/⌘ K`). Muestra con qué cliente está trabajando ("Client: Ana R.") y se puede cambiar o quitar. Al cambiar de cliente empieza una conversación nueva.
3. **Tarjetas de confirmación**, no texto: cliente, fecha, código, monto y destinatario, con **Confirm · Edit · Cancel**. Edit abre el diálogo que ya existe, prellenado. Un pedido con varios pasos muestra una tarjeta por paso.
4. **Research**, una pestaña del panel con otro aspecto y el aviso "No client data is sent".
5. **Para revisar**, en el panel del día: borradores sin firmar, sesiones sin nota y facturas pendientes. Son consultas normales; no requieren IA.

Evitar: una página de chat como único acceso, un globo flotante sobre la nota, y botones de "firmar" o "aceptar todo" junto a un borrador de IA. En el teléfono: dictar, y el panel a pantalla completa.

La interfaz sigue en inglés, como el resto. El asistente contesta en el idioma en que ella escribe, y las notas se redactan en español.

## 8. Arquitectura y privacidad
- **Claude en Amazon Bedrock**, bajo el BAA de AWS ya aceptado. Bedrock, Transcribe, Textract, Chime SDK y SES figuran en la [lista de servicios elegibles para HIPAA](https://aws.amazon.com/compliance/hipaa-eligible-services-reference/) (14 dic 2026). El código actual llama a la API de Anthropic directamente y pide una clave por práctica: se reemplaza por el SDK de Bedrock con el rol de IAM de la tarea.
- **Retención `none`**, fijada en la cuenta y protegida con una política de la organización. Esto decide el modelo: en Bedrock, **Claude Opus 5.6 y los Fable exigen hasta 30 días de retención y posible revisión humana de AWS** ([documentación](https://docs.aws.amazon.com/bedrock/latest/userguide/data-retention.html)). Se descartan para datos clínicos.
- **Modelo:** empezar con **Claude Sonnet 5.6** para todo. Cuesta la mitad que Opus 5.5 por token. Se comparan los dos con los casos de prueba, sobre todo en transcripciones largas y con *spanglish*; si Sonnet falla en una tarea, solo esa pasa a Opus 5.5. El modelo es configurable por tarea. AWS no nombra a ninguno de los dos entre los que exigen revisión, pero hay que comprobar en la cuenta que aceptan `none`.
- **Interruptores:** integración nueva `ai_bedrock` (no reutilizar `ai`, que enciende además el agente que responde a clientes y el canal de texto) y el módulo `assistant` por práctica.
- **Datos nuevos:** `ai_sources` (la fuente; se borra al firmar o a los 30 días), `ai_drafts` (nota, modelo, versión del *prompt*, procedencia por campo) y `ai_style_rules`.
- **Auditoría nueva:** `ai.source_uploaded`, `ai.draft_generated`, `ai.source_deleted`, `ai.research_query`, `ai.style_updated`. Sin contenido.
- **Costo:** con una transcripción de 50 minutos (unos 15 000 tokens) más instrucciones y unos 4 000 de salida, una nota sale en **8 a 13 centavos** a precio de lista de Sonnet 5.6 ($2 / $10 por millón de tokens); con Opus 5.5, el doble. La transcripción en vivo se cobra aparte. Bedrock tiene tarifas propias: confirmar.

### Qué arreglar antes de encender el asistente actual
**Hecho en la fase 0** (22 dic 2026).
- `confirmOperatorWrite` **no escribe en la auditoría**.
- Su `book_appointment` crea la cita directamente: no dispara la automatización `appointment_booked` ni da los avisos de la ruta normal (conflictos, consentimiento de telepsicología).
- Solución: extraer servicios compartidos (citas, cargos, facturas) y que la ruta y el asistente llamen al mismo código.
- Una confirmación repetida (doble toque) no debe cobrar ni enviar dos veces.

## 9. Fases

| Fase | Contenido | Se considera lista cuando |
|---|---|---|
| **0. Base** | Bedrock con retención `none`, servicios compartidos, auditoría, tablas, casos de prueba ficticios | Una llamada funciona en producción sin datos reales y queda auditada |
| **1. Notas** (construida el 29 dic: [`RESULTADOS_IA_NOTAS.md`](../RESULTADOS_IA_NOTAS.md)) | Borrador DAP e intake desde texto escrito o archivo; vista de fuente y borrador | Cero datos inventados y riesgo siempre vacío en los casos de prueba; ella prefiere corregir el borrador a escribir desde cero |
| **2. Voz** | Dictado para presenciales; después, transcripción en vivo de la teleconsulta (B12) con consentimiento | Probada con sesiones inventadas y *spanglish*; sin consentimiento no se puede transcribir |
| **3. Consultas** | Panel lateral, solo lectura, con enlaces | Cada afirmación enlaza a su registro; "no aparece" cuando no hay dato |
| **4. Gestiones** | Citas, tareas, cargos, facturas y envíos, con tarjetas. En paralelo, sin IA: recordatorios (A1) | Ninguna escritura sin confirmación; todo auditado |
| **5. Estilo** | Perfil de estilo y rúbrica | Los borradores necesitan menos cambios que en la fase 1 |
| **6. Investigación** | Directorio de códigos, ICD-10-CM y PubMed | Toda cita existe y abre |
| *En pausa* | *Fotos de apuntes a mano* | |

La fase 1 va primero porque las dos formas de voz terminan en el mismo texto y el mismo borrador. El estilo va después porque necesita borradores corregidos de los que aprender.

**Casos de prueba:** unas 20 sesiones ficticias en español de Puerto Rico, con *spanglish*, letra difícil, información que falta, menciones de riesgo y texto que intenta dar órdenes a la IA. Se corren en cada cambio de *prompt* o de modelo. Nunca con clientes reales.

## 10. Decisiones
**Tomadas el 22 de diciembre de 2026:**
- Fuentes (cambiado el 28 de diciembre): escrito o dictado en presenciales; transcripción sin audio guardado en teleconsultas. Fotos en pausa.
- La fuente se borra al firmar la nota.
- El asistente puede crear cargos y enviar facturas y recibos, con confirmación.
- No se pide la licencia del DSM-5.
- Se empieza con Sonnet.

**Pendientes:**
1. ⬜ **Resúmenes del directorio de códigos:** si se pueden usar (asesor legal) y si son correctos (ella).
2. ⬜ **Rúbrica de buenas prácticas:** ella la revisa y la aprueba.
3. ⬜ **Consentimiento:** texto para el cliente, con su asesor legal.
4. ⬜ **Registrar pagos** con el asistente: propuesta, sí, con confirmación.
