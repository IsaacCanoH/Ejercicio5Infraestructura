# Circuito DevOps en la nube

Infraestructura y automatización del gestor de proyectos. El cliente, la API y PostgreSQL se ejecutan en Render. GitHub Actions realiza las validaciones y las pruebas de rendimiento; Grafana Cloud recoge las métricas, las trazas y evalúa las alertas. La operación del circuito no requiere mantener una computadora encendida.

## Componentes

| Componente | Servicio | Acceso |
|---|---|---|
| Cliente Spring Boot | Render | [Abrir aplicación](https://ejercicio5cliente-rs8m.onrender.com/login) |
| API Spring Boot | Render | [Consultar salud](https://ejercicio5myapigestor-1rp1.onrender.com/actuator/health) |
| PostgreSQL 18 | Render, recurso `gestor-postgres` | Conexión de la API mediante JDBC con TLS |
| CI y pruebas de rendimiento | GitHub Actions | [Workflows y reportes](https://github.com/IsaacCanoH/Ejercicio5Infraestructura/actions) |
| Métricas, tablero, alertas y trazas | Grafana Cloud | Stack del proyecto |

[Diagrama editable](diagramas/arquitectura-cloud.drawio) · [Ver diagrama](diagramas/arquitectura-cloud.png)

## Repositorios

- [Cliente](https://github.com/IsaacCanoH/Ejercicio5Cliente): interfaz, integración con la API, pruebas y Dockerfile.
- [API](https://github.com/IsaacCanoH/Ejercicio5MyAPIGestor): operaciones del gestor, acceso a PostgreSQL, pruebas y Dockerfile.
- [Infraestructura](https://github.com/IsaacCanoH/Ejercicio5Infraestructura): Blueprint, workflows, pruebas de k6 y evidencias.

## Flujo del circuito

1. Los cambios se suben a una rama y se revisan mediante un pull request.
2. En los repositorios de las aplicaciones, GitHub Actions compila, ejecuta las pruebas, genera Surefire y JaCoCo y comprueba la construcción Docker. CodeQL realiza el análisis SAST.
3. Render despliega las aplicaciones desde `main` después de aprobar los checks configurados.
4. El navegador accede al cliente por HTTPS; el cliente consulta la API y la API utiliza PostgreSQL.
5. Grafana Cloud recoge las métricas de Actuator y las trazas de OpenTelemetry. Sus reglas evalúan la disponibilidad de la recolección y notifican por correo.
6. El workflow de rendimiento ejecuta los perfiles base y carga contra los servicios publicados y conserva los resultados descargables.

## Infraestructura como Código

[`render.yaml`](render.yaml) define los dos servicios web y PostgreSQL mediante Render Blueprints. Conserva los Dockerfiles de cada aplicación, la región Oregon, los planes configurados y `autoDeployTrigger: checksPass`.

Para reproducir la configuración:

1. Crear un Blueprint en Render vinculado a este repositorio, rama `main`, archivo `render.yaml`.
2. Si se utilizan los recursos existentes, comprobar su asociación antes de sincronizar. Para una instalación nueva, revisar los recursos y planes que propone Render.
3. Proporcionar en Render las variables privadas declaradas con `sync: false`:

| Variable | Uso |
|---|---|
| `API_BASE_URL` | URL HTTPS de la API utilizada por el cliente. |
| `DB_URL` | URL JDBC de PostgreSQL con TLS utilizada por la API. |
| `MONITORING_PASSWORD` | Contraseña de Actuator de cada aplicación. |
| `OTEL_EXPORTER_OTLP_HEADERS` | Autenticación del envío de trazas a Grafana Cloud. |

El usuario de monitoreo es `monitor`. La API obtiene `DB_USERNAME` y `DB_PASSWORD` mediante referencias al recurso PostgreSQL del Blueprint. Las contraseñas y los tokens se proporcionan en los paneles de Render y Grafana Cloud.

4. En una base nueva y vacía, preparar el esquema con `src/test/resources/schema-ci.sql` del repositorio de la API mediante una conexión SQL autorizada. La API usa validación del esquema al arrancar; el Blueprint no ejecuta ese SQL. Conservar los datos y el esquema de una base existente.
5. Sincronizar el Blueprint y comprobar que el cliente y la API devuelven HTTP 200 en `/actuator/health`.
6. Abrir la aplicación y comprobar el recorrido cliente → API → PostgreSQL.

La sincronización del Blueprint aplica la configuración de recursos. El despliegue de código de cada aplicación se gestiona desde su propio repositorio. Las conexiones, el tablero y las alertas de Grafana Cloud se configuran en ese servicio; no están aprovisionados por `render.yaml`.

## Validación de infraestructura

[`ci.yml`](.github/workflows/ci.yml) se ejecuta al subir cambios a `main` o a ramas `feature/**`, al abrir o actualizar un pull request hacia `main` y mediante **Run workflow**.

- Valida `render.yaml` contra el esquema JSON oficial de Render con [`scripts/validar_render.py`](scripts/validar_render.py).
- Revisa ambos perfiles con `k6 inspect --execution-requirements`.
- Comprueba la configuración sin desplegar recursos ni generar carga.

La protección actual de `main` exige el nombre heredado **Validar Docker Compose**. Ese check se conserva como comprobación de compatibilidad: solo aprueba cuando termina correctamente **Validar infraestructura cloud**. La protección del repositorio mantiene sus requisitos.

## Métricas y tablero

En Grafana Cloud, configurar dos conexiones **Metrics Endpoint** con intervalo de **60 segundos**, autenticación Basic, usuario `monitor` y la contraseña de monitoreo de la aplicación correspondiente:

| `scrape_job` | Endpoint HTTPS |
|---|---|
| `gestor_api_render` | `https://ejercicio5myapigestor-1rp1.onrender.com/actuator/prometheus` |
| `gestor_cliente_render` | `https://ejercicio5cliente-rs8m.onrender.com/actuator/prometheus` |

El tablero **Monitoreo Gestor - API y Cliente - Cloud** utiliza la fuente de métricas terminada en `-prom`. Su variable personalizada `servicio` tiene los valores:

```text
API : gestor_api_render, Cliente : gestor_cliente_render
```

Sus seis paneles muestran disponibilidad de la recolección, CPU del proceso, memoria heap, solicitudes acumuladas, tiempo promedio de respuesta y respuestas HTTP 5xx. El selector filtra mediante `scrape_job="$servicio"`. Las consultas HTTP excluyen Actuator y el tiempo promedio utiliza una ventana de cinco minutos; necesita solicitudes recientes para mostrar datos.

Para comprobar la recepción, abrir Explore y consultar:

```promql
metrics_endpoint_export_response_success{
  scrape_job=~"gestor_api_render|gestor_cliente_render"
}
```

El valor `1` indica una recolección correcta y `0` una recolección fallida. La revisión funcional de la aplicación se complementa con sus rutas de salud y las pruebas de k6.

## Alertas en Grafana Cloud

Crear reglas **Grafana-managed** en la carpeta `Gestor DevOps`, grupo `gestor-cloud`, con evaluación cada **1 minuto**, período pendiente de **2 minutos**, consulta **Instant** y condición **IS BELOW 0.5**:

| Regla | Consulta |
|---|---|
| `MetricasAPINoDisponibles` | `min(metrics_endpoint_export_response_success{scrape_job="gestor_api_render"})` |
| `MetricasClienteNoDisponibles` | `min(metrics_endpoint_export_response_success{scrape_job="gestor_cliente_render"})` |

Configurar **No data** y **Error or timeout** como `Alerting`, y **Keep firing for** como `None`. Asociar ambas reglas al contacto de correo **gestor-correo** y habilitar el aviso de resolución.

La prueba controlada consiste en multiplicar temporalmente la consulta por `0`, guardar, esperar **Pending → Firing** y comprobar el correo. Después se restaura la consulta original y se verifica el estado Normal y la notificación de resolución. El envío tiene sus propios tiempos de espera; recibir el correo es parte de la comprobación. Esta simulación valida la regla y su notificación, sin representar una caída real de la aplicación.

## Registros y trazas

Los registros de las aplicaciones se consultan en **Logs** de cada servicio de Render. Las trazas se consultan en la fuente Tempo de Grafana Cloud.

Los Dockerfiles incluyen OpenTelemetry Java Agent 2.34.0. El Blueprint activa el agente, utiliza OTLP mediante HTTP/protobuf sobre HTTPS y define estos nombres:

- `gestor-cliente-render`
- `gestor-api-render`

Para recibir trazas, configurar una política de acceso de Grafana Cloud con permiso `traces:write` y proporcionar sus cabeceras de autenticación en `OTEL_EXPORTER_OTLP_HEADERS` de ambos servicios. El agente mantiene desactivada la exportación de métricas y logs: las métricas se recogen mediante Metrics Endpoint y los registros se consultan en Render.

Para comprobar una traza, realizar una consulta o abrir un proyecto en la aplicación y ejecutar en Explore, modo TraceQL:

```traceql
{ resource.service.name = "gestor-cliente-render" }
```

Abrir una traza y revisar las operaciones conectadas del cliente, la API y PostgreSQL. [`trazas/resultado-trazas-render.json`](trazas/resultado-trazas-render.json) conserva una exportación de `POST /actualizarProyecto` con siete spans, operaciones HTTP 200 y ningún span marcado como error.

## Pruebas automáticas de rendimiento

[`rendimiento.yml`](.github/workflows/rendimiento.yml) comprueba la salud de ambos servicios y ejecuta k6 2.4.0 en GitHub Actions con [`rendimiento/prueba-carga.js`](rendimiento/prueba-carga.js).

| Perfil | Carga |
|---|---|
| Base | 1 usuario virtual durante 30 segundos. |
| Carga | Aumento gradual hasta 5 usuarios virtuales durante 90 segundos. |

Cada recorrido abre inicio y login, consulta proyectos, tareas y comentarios desde el cliente y consulta proyectos directamente en la API. Deja un segundo entre operaciones y verifica HTTP 200 y el contenido esperado. La página de login se comprueba mediante HTTP; el ensayo no realiza autenticación ni ejecuta JavaScript del navegador.

Se necesita al menos un proyecto existente con una tarea asociada; la lista de comentarios puede estar vacía. La preparación descubre los identificadores y las seis operaciones realizan consultas de lectura. Cada operación debe recibir solicitudes, tener p95 inferior a 2000 ms, menos de 1 % de fallos HTTP y más de 99 % de comprobaciones correctas.

La ejecución comienza al integrar cambios en `main` de **infraestructura**. También puede iniciarse desde **Actions → Pruebas de rendimiento → Run workflow → main**. Mide la versión publicada en ese momento; no se activa por cada despliegue de los repositorios de las aplicaciones.

Base y carga se ejecutan en orden. La carga se intenta aunque falle base, siempre que la preparación haya terminado correctamente. Los resultados disponibles se publican como un artefacto con cuatro archivos JSON/TXT durante siete días, incluso cuando una prueba falla. La concurrencia del workflow evita superponer sus ejecuciones.

### Resultado de referencia del script ampliado

[Ejecución automática del 29 de noviembre de 2026](https://github.com/IsaacCanoH/Ejercicio5Infraestructura/actions/runs/46312321034) · [Reportes conservados](rendimiento/resultados-ci/2026-11-29/)

| Resultado | Base | Carga |
|---|---:|---:|
| Recorridos completos | 5 | 52 |
| Solicitudes de las seis operaciones | 30 | 312 |
| Comprobaciones correctas | 60/60 | 624/624 |
| Fallos HTTP | 0 % | 0 % |
| Mayor p95 entre las operaciones | 410.11 ms | 266.79 ms |

Cada perfil incluye dos consultas adicionales de preparación: los totales de los reportes son 32 y 314 solicitudes. Los cuatro reportes ubicados directamente en `rendimiento/` corresponden al ensayo anterior de dos operaciones y se conservan como evidencia histórica; la referencia del script actual está en `rendimiento/resultados-ci/2026-11-29/`.

## Comprobación de la demostración

1. Mostrar el Blueprint, sus recursos y la aplicación funcionando en Render.
2. Mostrar los checks de las aplicaciones y el análisis de CodeQL en GitHub.
3. Ejecutar el workflow de rendimiento y descargar sus reportes.
4. Abrir el tablero de Grafana Cloud y alternar API/Cliente; generar actividad para ver nuevos datos.
5. Mostrar las reglas de alerta, su historial y los correos de la prueba controlada, con las consultas originales restauradas.
6. Revisar una traza en Tempo y los registros de las aplicaciones en Render.

## Referencias

- [Render Blueprints](https://render.com/docs/infrastructure-as-code)
- [Especificación y validación de render.yaml](https://render.com/docs/blueprint-spec)
- [Grafana Cloud Metrics Endpoint](https://grafana.com/docs/grafana-cloud/observe-and-act/monitor-infrastructure/integrations/integration-reference/integration-metrics-endpoint/)
- [Grafana Alerting](https://grafana.com/docs/grafana/latest/alerting/)
- [Umbrales de k6](https://grafana.com/docs/k6/latest/using-k6/thresholds/)
