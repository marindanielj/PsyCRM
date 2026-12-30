# IA fase 1: borrador de nota desde texto (29 dic 2026)

## 1. Qué hace
En una nota **sin firmar**, el botón **Draft with AI** (en el intake, **Borrador con IA**):
1. Ella escribe o pega lo que pasó, o añade un archivo `.txt` o `.vtt`.
2. El modelo devuelve una propuesta: los cuatro campos DAP, o las secciones de su formulario de intake.
3. La conversación avanza como en un chat. En pantalla ancha la nota queda al lado del chat y, al tomar una sección, se abre su paso; en pantalla estrecha el chat cubre la nota. Ella toma sección por sección (**Use** / **Add below**). No hay "aceptar todo" y nunca se reemplaza lo que ella escribió.
4. Arriba aparecen los avisos y las frases textuales sobre riesgo. Al final, lo que falta.

Riesgo, diagnóstico, examen mental y "Peligrosidad" **no se le piden al modelo**: no tiene dónde escribirlos.

## 2. Datos
- El texto de origen se guarda cifrado en la base (`ai_sources`) antes de llamar al modelo, y se borra al firmar la nota o a los 30 días.
- `ai_drafts` anota modelo, versión de las instrucciones (`note-4`) y de qué fuente salió cada campo. La propuesta en sí no se guarda.
- Auditoría: `ai.source_uploaded`, `ai.draft_generated`, `ai.source_deleted`; leer la fuente cuenta como ver la nota. Sin contenido.

## 3. Cómo se enciende
Con la integración `ai_bedrock` (`cdk deploy -c enableAi=true`, ya hecho). **Al desplegar este código el botón aparece.** Se apaga quitando la integración.
Para probarlo en local sin AWS: `DEV_FAKE_AI=1 npm run dev:local` y `npm run dev`.

## 4. Verificado y no verificado
- Verificado: pruebas de la ruta (no toca la nota, borra al firmar, otra práctica no llega), y el flujo en un navegador con un modelo simulado.
- Contra Ergo (30 dic): los 20 casos en las dos formas, sin alertas; al leerlos apareció un sentido invertido y comentarios sobre "la fuente" dentro de la nota. Las instrucciones `note-2` lo corrigen; `note-3` añade las instrucciones de la terapeuta. **Ni esas ni las siguientes se han corrido contra Ergo.**

## 5. Pendiente
- Resaltar de qué frase salió cada párrafo.
- Archivos `.docx` y `.pdf`.
- El interruptor por práctica (módulo `assistant`) de la spec: hoy manda solo la integración.
- Transcripción de la teleconsulta.

## 6. Dictado (30 dic)
Es **la voz de la terapeuta, después de la sesión**, para contar lo que pasó o pedir cómo quiere la nota. No captura sesiones.
- El panel es una conversación, con una sola caja (adjuntar, micrófono, enviar). El primer mensaje y los archivos son el material; los mensajes siguientes son pedidos ("más breve") y es lo único que el modelo sigue como instrucción. Los pedidos no se guardan.
- El audio va del navegador a Amazon Transcribe (es-US y en-US) con una URL firmada de 5 minutos; no pasa por el servidor ni se guarda. Máximo 10 minutos seguidos.
- Falla cerrado: sin la política de exclusión de servicios de IA en la organización, no se firma la URL.
- **Apagado por defecto.** Se enciende con `cdk deploy ... -c enableDictation=true` (junto a `enableAi=true`). Eso añade la integración `ai_dictation` y dos permisos.
- Verificado: pruebas y un navegador con micrófono falso y Transcribe simulado. **Sin verificar contra Transcribe real.**
