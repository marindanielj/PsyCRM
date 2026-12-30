# IA, fase 0: la base

Construida el 22 de diciembre de 2026. Plan completo: [`specs/future-ai-assistant.md`](specs/future-ai-assistant.md).

**La terapeuta todavía no ve nada nuevo.** Esto es la conexión, las reglas de privacidad y las pruebas sobre las que se construyen los borradores de notas (fase 1). Está apagado hasta que se encienda a propósito.

## 1. Qué hace
- **Conexión con Claude en Amazon Bedrock** (`server/lib/ai/client.ts`). La credencial es el rol de la tarea; no hay clave.
  - Antes de enviar algo comprueba que la cuenta tenga retención `none`, y lo vuelve a comprobar cada 5 minutos. Con otro valor, o si no puede leerlo, **no envía nada**.
  - Una respuesta cortada, rechazada o con otra forma es un error, nunca un borrador a medias.
  - Los errores guardan solo su tipo. El mensaje del proveedor se descarta porque podría citar la sesión.
- **Modelo por tarea** (`server/lib/ai/models.ts`): Sonnet 5.6 para todo. `BEDROCK_TASK_MODELS` cambia una sola tarea. El servidor no arranca con un modelo que exija revisión humana de AWS ni con uno que pueda salir de EE. UU.
- **Fuentes de los borradores** (`ai_sources`): cuelgan de una nota en borrador y se borran de verdad al **firmar** la nota, al **borrarla** o a los **30 días**. Cada borrado queda en la auditoría. La base de datos también las borra por su cuenta si algo firma una nota por otro camino. La limpieza de los 30 días corre cada hora aunque la IA esté apagada.
- **Borradores** (`ai_drafts`): modelo, versión del *prompt* y de dónde salió cada campo. No admite citas, porque sobrevivirían a la fuente.
- **Reglas de estilo** (`ai_style_rules`): solo la tabla. Se usa en la fase 4.
- **20 sesiones inventadas** (`server/lib/ai/fictional-cases.ts`), con lo que un borrador debe conservar, lo que no puede inventar y la frase de riesgo que debe mostrar.
- **El asistente actual, corregido.** Lo que se confirma en el chat ahora:
  - queda en la auditoría a nombre de quien confirma, con la marca `via: assistant`;
  - al agendar, usa el mismo código que el calendario: misma automatización y mismos avisos;
  - no se repite con un doble toque. Si algo se interrumpió a la mitad, pide revisar antes de intentarlo otra vez.
- **Envío de facturas y recibos** en una sola función (`server/lib/send-billing-document.ts`), lista para que el asistente la use en la fase 3.

El asistente actual **no** se enciende con `ai_bedrock`: sigue atado a `ai`. Se conectará a Bedrock en la fase 2, con sus instrucciones nuevas.

## 2. Qué falta probar
Nada de esto se ha probado contra AWS: el entorno de desarrollo no tiene acceso a la cuenta.
- Una llamada real a Bedrock.
- Que Sonnet 5.6 funcione con retención `none` en esta cuenta.
- El permiso de IAM (`infra/`), que solo se comprobó sintetizando la plantilla.
- **Letra a mano de verdad.** Los casos traen el texto ya transcrito, con `[ilegible]`. Para la fase 1 hacen falta fotos de esas sesiones inventadas copiadas a mano.

## 3. Cómo encenderla
**Con qué acceso:** IAM Identity Center, usuario `daniel`, conjunto `PsycrmAdmin`, cuenta `psycrm-prod`, región `us-east-1`. Comprobar antes con `aws sts get-caller-identity`. La política de la organización (paso 2) se crea en la **cuenta administradora**, donde `PsycrmAdmin` no está asignado. (`psycrm_admin` es otra cosa: el usuario maestro de la base de datos.)

**El orden importa:** el código nuevo tiene que estar desplegado **antes** de `cdk deploy -c enableAi=true`. La imagen anterior no conoce `ai_bedrock` y no arrancaría.
1. **Retención `none`** en la cuenta de producción (Bedrock no la muestra en la consola):
   ```bash
   aws bedrock put-account-data-retention --mode none --region us-east-1
   aws bedrock get-account-data-retention --region us-east-1   # debe decir none
   ```
2. **Protegerla** con una política de la organización, para que nadie pueda cambiarla. AWS publica el ejemplo exacto ("Example SCP to require zero data retention") en la [página de retención](https://docs.aws.amazon.com/bedrock/latest/userguide/data-retention.html).
3. **Acceso al modelo**: confirmar que la cuenta puede usar Claude Sonnet 5.6 en `us-east-1`. La primera vez, Anthropic puede pedir un formulario de uso.
4. **Desplegar el código:** fusionar la rama en `main`. El workflow construye la imagen, migra (4 tablas nuevas) y actualiza el servicio. Anotar el SHA del commit: es la etiqueta de la imagen.
5. `cdk deploy` desde ese mismo código, con `-c enableAi=true`, `-c imageTag=<SHA nuevo>` y **todos** los `-c` de siempre (`desiredCount=1`, `enableVideo=true`, dominio y certificado…). El que falte se revierte.
6. **Probar** con una sesión inventada:
   ```bash
   aws ecs run-task --cluster psycrm --launch-type FARGATE --task-definition psycrm-app \
     --network-configuration "awsvpcConfiguration={subnets=[$SUBNETS],securityGroups=[$SG],assignPublicIp=ENABLED}" \
     --overrides '{"containerOverrides":[{"name":"app","command":["npm","run","ai:check"]}]}'
   ```
   El registro debe decir `ai-check ok: us.anthropic.claude-sonnet-5-6, retention none, …` y la página de auditoría debe mostrar "AI connection tested with an invented session". Con eso la fase 0 está lista.

### Amazon Ergo mientras Sonnet 5.6 no esté disponible (29 dic 2026)
La cuenta no tiene acceso a Sonnet 5.6 (caso abierto con soporte). El código acepta también Amazon Ergo (`us.amazon.ergo-1.0`, por la API Converse; cero retención según su [ficha](https://docs.aws.amazon.com/bedrock/latest/userguide/model-card-amazon-ergo-1-0.html)). No es el modelo por defecto: se decide después de leer los borradores de los casos ficticios.

En CloudShell de `psycrm-prod`, desde el código de la rama (no hace falta desplegar nada):
```bash
npm ci --legacy-peer-deps --no-audit --no-fund
npm run ai:eval -- us.amazon.ergo-1.0   # escribe ai-eval-us-amazon-ergo-1-0.md
```
Las alertas automáticas solo señalan dónde mirar; que no haya inventos se comprueba leyendo.

### Fase 0 encendida en producción (29 dic 2026)
- Modelo: `us.amazon.ergo-1.0` (`-c aiModel=us.amazon.ergo-1.0`, que hay que repetir en cada `cdk deploy` junto con `-c enableAi=true`). Sonnet 5.6 sigue sin acceso en la cuenta.
- Imagen `b166cbc`. `ai:check` en una tarea de ECS: `ai-check ok: us.amazon.ergo-1.0, retention none`.
- Sin comprobar: las dos políticas de la organización (retención `none` y exclusión de servicios de IA). La segunda es obligatoria antes de transcribir.
- La app todavía no tiene ninguna pantalla que use la IA.

## 4. Decisiones que cambian documentos anteriores
- **D-36** ("la IA nunca toca dinero") cambia: podrá crear cargos y enviar facturas y recibos, siempre con confirmación; nunca anular ni reembolsar. Falta anotarlo en `DECISIONS_ACTIVE.md`, que no está en este repositorio. En el código, la prohibición sigue vigente hasta la fase 3.
