# Resultados: sesiones por video integradas (B5, fase 2)

Construido el 25 de noviembre de 2026 sobre **Amazon Chime SDK** (confirmado por la terapeuta: está bajo el BAA de AWS). Spec original: [`specs/future-telehealth.md`](specs/future-telehealth.md).

## Qué hay

| Pieza | Dónde | Qué hace |
|---|---|---|
| Modalidad en la cita | `appointments.modality`, `calendars.default_modality` | `in_person`, `telehealth_video` o `phone`. La cita toma el valor de su calendario si no se elige otro. La nota usa el mismo vocabulario |
| Sala por cita | `video_meetings`, `video_meeting_events` | Una sala por cita. Guarda solo la hora de cada entrada y salida: **sin grabación, sin contenido** |
| Enlace del cliente | `/v/<token>` | Español, para teléfono. Confirma dónde está, si está en Puerto Rico y si está en un lugar privado; sala de espera; entra cuando la terapeuta le admite |
| Sala de la terapeuta | `/api/loc/:loc/video/appointments/:id/room` | Ve lo que el cliente confirmó, **admite**, conduce la sesión y puede **terminarla para todos** |
| Agenda | botones **Join video** y **Copy message** | Abren la sala; copian el texto listo para pegar (hora en hora de Puerto Rico, enlace, 15 minutos antes) |
| Aviso de consentimiento | al agendar y en la sala | Si el cliente no firmó el consentimiento de telepsicología: aviso, **nunca bloqueo** |

## Reglas

- **Vigencia del enlace:** desde 15 minutos antes del inicio hasta **60 minutos después del fin programado**. Fuera de eso la página dice "aún no está abierta" o "ya terminó".
- **El enlace** se deriva del id de la sala con un HMAC de `SESSION_SECRET`, así se puede volver a copiar; en la base de datos solo queda su sha256. Rotar `SESSION_SECRET` invalida los enlaces emitidos.
- **El cliente no entra** hasta que la terapeuta abrió la sala y le admitió.
- **Auditoría:** `appointment.video_started`, `appointment.video_admitted`, `appointment.video_ended` (sin contenido). Entradas y salidas, en `video_meeting_events`.
- Las rutas de video **solo existen si `CHIME_REGION` está definida**. Sin ella no hay botones ni página `/v`.

## Abrir, editar y borrar una cita

Pedido el mismo día: no había forma de abrir una cita para ver sus detalles ni de modificarla o borrarla.

- **Abrir:** pulsar una cita en el mes o en la agenda (también con Enter) abre una ventana con sus detalles: hora, calendario, cliente, cómo se realiza, lugar, notas, estado, y **Join video** / **Copy message** si es por video.
- **Editar:** título, cliente, fecha, hora, duración, modalidad, lugar, notas y estado, en una sola petición (`PATCH /appointments/:id`). El servidor aplica detalles, cambio de hora y cambio de estado **juntos o ninguno**: si el nuevo horario ya está ocupado, tampoco se guarda el título.
- **Borrar:** `DELETE /appointments/:id`. Pide confirmación. Un cargo hecho a partir de la cita **no se toca** (guarda el id solo como información).
- **No se puede borrar** una cita con **nota de sesión** (el mensaje sugiere marcarla como cancelada) ni con una **sala de video en curso**.
- **Modalidad:** no se puede cambiar en una cita **completada** (el lugar de servicio de la facturación depende de ella) ni **mientras la sala de video está en curso** (termínela primero desde la sala). Pasar a video sin consentimiento firmado avisa, no bloquea.
- **Bitácora:** `appointment.updated` (solo **nombres** de campos, nunca el texto; la modalidad con de/a), y por fin se usa `appointment.deleted`.
- **Cliente:** el cliente de una cita tiene que ser de esta práctica, al agendar y al editar (antes, agendar aceptaba el id de un cliente de otra práctica).

## Primera llamada real (26 de noviembre de 2026): no conectó

La primera prueba con Chime real falló en los dos lados con "No pudimos conectar la sesión". Causas y arreglos:

1. **`ReferenceError: global is not defined`** (la causa de que ningún lado conectara). El código de Chime en el navegador espera el objeto `global` de Node y el modo biblioteca de Vite no lo define; la llamada moría al empezar. Arreglo: `define: { global: 'globalThis', 'process.env.NODE_ENV': … }` en `vite.video.config.ts`, con una prueba que lo vigila. Las pruebas anteriores con un Chime simulado nunca llegaban a iniciar una llamada, por eso no lo vieron.
2. **Admitir antes de abrir la sala dejaba al cliente sin sala.** Ahora **Admit abre la sala** (si Chime no la puede abrir, no se admite a nadie y la terapeuta ve el motivo).
3. **Un solo mensaje genérico para todo.** Ahora cada fallo dice qué pasó: sala aún no abierta, servicio de video no disponible (502), librería no cargada, permisos de cámara/micrófono, o "la llamada se interrumpió (código: …)" con el estado del SDK de Chime. Una llamada que no conecta en **25 segundos** se declara fallida en vez de quedarse en negro, y mientras tanto se ve "Conectando…".
4. **La bitácora del servidor no decía nada** (`request failed … unknown`). Ahora un fallo de Chime registra la **llamada** (`createMeeting`, `createAttendee`, `endMeeting`) y el **nombre del error** de Amazon (por ejemplo `AccessDeniedException`), sin ids, nombres ni texto del mensaje.

### Segunda prueba (26 de noviembre de 2026): la llamada arrancó, pero…

5. **La pantalla del cliente volvía a "Su terapeuta le espera" mientras el navegador pedía permiso de cámara y micrófono.** La página consulta cada 3 segundos si la terapeuta ya admitió; si sí y todavía no hay llamada, mostraba otra vez la tarjeta de espera. Mientras la persona tarda unos segundos en pulsar "Permitir" no existe aún la llamada, así que la consulta cambiaba la pantalla y, después de "Permitir", nadie la volvía a cambiar. Arreglo: la página recuerda que está entrando (`busy`) y la consulta no toca la pantalla hasta que la llamada arranque o falle. Mismo cuidado en la sala de la terapeuta (el botón "Open the room" ya no se reactiva solo mientras la llamada arranca). Las pruebas anteriores aceptaban el permiso al instante, antes de la primera consulta, por eso no lo vieron.
6. **Los dos paneles de video salían negros en la sala de la terapeuta.** La cámara propia se activaba **antes** de registrar el oyente de eventos del SDK, que anuncia el cuadro de video una sola vez, así que nunca se mostraba. Arreglo: el oyente se registra primero; la vista previa propia sale **directamente de la cámara** (no depende de ningún evento de la reunión); el video propio se envía cuando la llamada ya arrancó; y al terminar se apaga la cámara. Si la otra persona aún no entró, el panel grande dice "Esperando…" (antes era un cuadro negro sin explicación).

### Red lenta (prueba con "Slow 4G", 26 de noviembre de 2026)

Con la red limitada apareció el aviso de que "los pongs más recientes no llegaban", la conexión se cayó 1-2 segundos y volvió sola. Es el comportamiento previsto de la librería de Chime: la llamada manda un latido (ping) al servidor de señalización y espera el pong; si faltan varios seguidos, la librería recomienda reconectar y reconecta sola (`reconnection recommended due to: … missed pongs`). Lo que faltaba era avisar en pantalla (el aviso solo salía en la consola del navegador).

7. **Aviso de conexión en las dos pantallas.** "Reconectando… su conexión se interrumpió un momento" mientras la librería reconecta; "Su conexión está inestable. Si se corta el audio, apague su cámara." cuando la red va mal; el aviso se quita solo al recuperarse. (Sala de la terapeuta: lo mismo en inglés.)
8. **Sugerencia de apagar el video.** Si la conexión sigue mal, la librería sugiere dejar de enviar video para proteger el audio; la pantalla ofrece un botón **"Apagar mi video"** (y el botón de cámara de siempre permite volver a encenderla). No es automático: lo decide la persona. Si la cámara ya está apagada no se ofrece.
   Pruebas: las pantallas (`video-page-behavior.test.ts`) y el paquete contra un SDK simulado que dispara esos eventos (`video-bundle-entry.test.ts`, que también protege los arreglos de las dos pruebas anteriores: oyente antes que cámara, vista previa propia, presencia, fin único).

### Pacientes que no oían a la terapeuta (8 de diciembre de 2026)

Desde la laptop de la terapeuta, varios pacientes no la oían; el navegador de ella sí enviaba audio, y en casa (las dos puntas en computadora) todo se oía. Causa más probable, reproducida en Chromium con la política estricta de reproducción (`--autoplay-policy=user-gesture-required`, parecida a la de Safari): **el navegador del paciente bloqueaba el sonido en silencio.** La librería de Chime no llama a `play()`: conecta la voz al elemento `<audio autoplay>` cuando la llamada ya conectó, varios segundos después del toque en "Entrar", y Safari (sobre todo en iPhone) solo deja empezar el sonido dentro del toque. El aviso de error de esa conexión se ignoraba. Con el código anterior el elemento quedaba en pausa con la voz conectada; con el arreglo suena.

9. **El toque en "Entrar" despierta el audio en ese mismo instante** (lo que Safari exige), y cuando llega la voz de la otra persona se reproduce de forma explícita.
10. **Si el navegador bloquea el sonido de todos modos, aparece "Su navegador bloqueó el sonido" con un botón "Activar sonido"** (un toque lo desbloquea). Ya no falla en silencio.
11. **Medidores de volumen en las dos pantallas, según los recibe el servidor de Chime**: "Su micrófono" y la otra persona. Si la barra de la terapeuta se mueve al hablar y el paciente no oye, el problema está del lado del paciente; si no se mueve, en su micrófono.
12. **Micrófono predeterminado del sistema** cuando el navegador lo indica (antes: el primero de la lista, que puede ser un micrófono virtual de Zoom/Teams).

No verificado: Safari real en iPhone y Mac (aquí solo hay Chromium). La llamada nunca espera al sonido para arrancar (una prueba lo protege: `play()` en un elemento vacío puede no responder nunca).

### Elegir micrófono y bocinas (8 de diciembre de 2026)

13. **Selectores de micrófono y bocinas en las dos pantallas**, debajo de los controles. Se pueden cambiar en plena llamada; la elección se recuerda en ese navegador para la próxima vez (si el aparato sigue conectado); si se conectan o desconectan unos audífonos, las listas se actualizan solas.
    - **Bocinas:** solo donde el navegador lo permite (`setSinkId`: Chrome y Edge). En Safari y en cualquier navegador de iPhone una página no puede elegir por dónde sale el sonido; ahí el selector no aparece y la pantalla explica que el sonido sale por donde lo indique el teléfono o la computadora.
    - Lo que se guarda en el navegador es solo el identificador del aparato (opaco, distinto para cada sitio), nada del paciente.

### Una copia vieja del paquete en el navegador (9 de diciembre de 2026)

Después de un despliegue, la MacBook de la terapeuta mostró los selectores de micrófono y bocinas **vacíos**: la página nueva esperaba que el paquete le mandara la lista de dispositivos, pero el navegador seguía usando la copia **vieja** del paquete, que no sabe hacerlo. Al recargar se arregló. El archivo siempre tenía el mismo nombre (`/video/chime-client.js`) y el servidor no decía cuánto tiempo guardarlo, así que cada navegador decidía por su cuenta. Con eso, cualquier despliegue podía dejar a alguien con la pantalla nueva y el comportamiento viejo (incluido el sonido bloqueado en iPhone), sin ningún error visible.

14. **El paquete lleva una huella de su contenido en la dirección**: `/video/chime-client.js?v=<12 caracteres>`, calculada al arrancar el servidor. Un despliegue que cambia el paquete cambia la huella, y todos los navegadores descargan el nuevo; si no cambió, el navegador lo conserva sin riesgo. Con huella se envía `Cache-Control: public, max-age=31536000, immutable`; sin huella (una página vieja, un marcador) `no-cache`, para que el navegador pregunte antes de usar su copia. Las páginas HTML que nombran la huella siguen siendo `no-store`. Solo pasan dígitos hexadecimales a la página.
    Comprobado en un navegador con perfil persistente: primera visita con una huella; se cambió el paquete y se reinició el servidor; la misma sesión pidió la dirección nueva y ejecutó el código nuevo. Pruebas: `video-bundle.test.ts` y `video-bundle-cache.test.ts` (aplicación armada, tres roturas verificadas).
    Ojo: las personas que ya tengan abierta una llamada siguen con el código con que la abrieron; solo les afecta al recargar o volver a entrar.

Para probarlo en local sin Chime real: `npm run build` y luego `DEV_FAKE_VIDEO=1 npm run dev:local` (sirve el paquete de la llamada; no conecta ninguna llamada).

## Falta antes de usarlo con clientes

1. **IAM y región (hecho en el código, falta desplegar):** `infra/` tiene ahora el ajuste `enableVideo`, **apagado por defecto**. Encendido (`-c enableVideo=true`), el rol de la tarea recibe **solo** `chime:CreateMeeting`, `chime:CreateAttendee` y `chime:DeleteMeeting` (nombres confirmados en la [referencia de autorización de servicio de AWS](https://docs.aws.amazon.com/service-authorization/latest/reference/list_chime.html)) y la app recibe `CHIME_REGION` (= la región del despliegue, `us-east-1`). Chime no admite limitar `CreateMeeting` a un recurso, así que la declaración va con `Resource: *`; las otras dos quedan igual, porque el formato del ARN de una reunión no se pudo probar antes de un despliegue.
   - Para encenderlo, agregar `-c enableVideo=true` al `cdk deploy` (junto con los demás `-c` de siempre).
   - **Cuidado:** si se vuelve a ejecutar `cdk deploy` **sin** esa bandera, se **quita** el permiso y las rutas de video dejan de existir. Es el mismo cuidado que ya hay con `imageTag`.
   - Con el ajuste apagado el rol queda exactamente como antes (solo enviar correo); la prueba que lo afirma sigue vigente y hay otra que exige que, encendido, sean exactamente esas tres acciones.
2. **Desplegar** con la bandera y comprobar en el navegador que la agenda muestra **Join video** (el botón solo aparece cuando la app tiene video).
3. **Probar con llamadas reales** desde un teléfono y desde un computador, incluida una conexión mala y un cliente que se cae y vuelve a entrar. Todo lo verificado hasta aquí fue contra un Chime simulado.
4. Confirmar la **tarifa vigente** de Chime SDK por minuto y participante.

## Límites conocidos

- **No hay correo ni recordatorio automático de citas** en PsyCRM (ni confirmación ni recordatorio con tiempo). Por eso el enlace va en **Copy message**, que la terapeuta pega en WhatsApp o SMS. Un recordatorio automático sería una pieza nueva (un disparador por tiempo en los flujos).
- La zona horaria que se muestra en la sala y en el mensaje es la de Puerto Rico, fija.
- No se identifica al cliente más allá del enlace: quien tenga el enlace y llegue a la sala de espera es admitido solo si la terapeuta lo decide.
- El consentimiento se busca por la plantilla sembrada `telepsychology`; una plantilla propia con otro nombre de familia no cuenta.

## Verificado

- Pruebas de servidor: vigencia del enlace, token, proveedor de Chime (con un cliente simulado), rutas de la terapeuta, rutas públicas y el flujo completo contra Postgres real (PGlite), incluida la aplicación ensamblada (CSP propia de la sala, 401 sin sesión, rutas ausentes con el video apagado).
- Navegador real (Chromium, perfil de teléfono): el cliente confirma y espera; la sala de la terapeuta muestra lo confirmado; al admitir, la página del cliente pasa a "lista". Sin errores de consola con la CSP estricta.
