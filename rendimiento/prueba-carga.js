import http from 'k6/http';
import { check, sleep } from 'k6';

const perfil = __ENV.PERFIL || 'base';

const urls = {
  api: 'https://ejercicio5myapigestor-1rp1.onrender.com',
  cliente: 'https://ejercicio5cliente-rs8m.onrender.com',
};

const perfiles = {
  base: { vus: 1, duration: '30s' },
  carga: {
    stages: [
      { duration: '15s', target: 1 },
      { duration: '15s', target: 5 },
      { duration: '45s', target: 5 },
      { duration: '15s', target: 0 },
    ],
  },
};

if (!perfiles[perfil]) {
  throw new Error('PERFIL debe ser base o carga');
}

const operaciones = [
  'pagina_inicio',
  'pagina_login',
  'proyectos_cliente',
  'tareas_cliente',
  'comentarios_cliente',
  'proyectos_api',
];

// Cada operacion debe recibir solicitudes y cumplir los limites.
const thresholds = {};

for (const operacion of operaciones) {
  const filtro = '{operacion:' + operacion + '}';

  thresholds['http_req_duration' + filtro] = ['p(95)<2000'];
  thresholds['http_req_failed' + filtro] = ['rate<0.01'];
  thresholds['http_reqs' + filtro] = ['count>0'];
  thresholds['checks' + filtro] = ['rate>0.99'];
}

export const options = {
  ...perfiles[perfil],
  tags: { perfil },
  summaryTimeUnit: 'ms',
  summaryTrendStats: ['avg', 'min', 'med', 'max', 'p(95)'],
  thresholds,
};

function idValido(valor) {
  return Number.isInteger(valor) && valor > 0;
}

// Descubre datos existentes sin crear ni modificar registros.
// La preparacion queda separada mediante etiquetas.
function obtenerDatos(ruta) {
  const respuesta = http.post(urls.api + ruta, null, {
    tags: { fase: 'preparacion' },
    timeout: '15s',
    redirects: 0,
  });

  if (respuesta.status !== 200) {
    throw new Error(
      'Preparacion: ' + ruta + ' respondio ' + respuesta.status
    );
  }

  let datos;

  try {
    datos = respuesta.json();
  } catch (_) {
    throw new Error(
      'Preparacion: ' + ruta + ' no devolvio JSON valido'
    );
  }

  if (!Array.isArray(datos)) {
    throw new Error(
      'Preparacion: ' + ruta + ' no devolvio una lista'
    );
  }

  return datos;
}

export function setup() {
  const proyectos = obtenerDatos('/buscarProyectos');
  const tareas = obtenerDatos('/buscarTareas');

  const pares = tareas
    .filter((tarea) =>
      tarea &&
      idValido(tarea.id_tarea) &&
      idValido(tarea.id_proyecto) &&
      proyectos.some((proyecto) =>
        proyecto && proyecto.id_proyecto === tarea.id_proyecto
      )
    )
    .map((tarea) => ({
      idProyecto: tarea.id_proyecto,
      idTarea: tarea.id_tarea,
    }));

  if (pares.length === 0) {
    throw new Error(
      'Se necesita al menos un proyecto existente con una tarea asociada.'
    );
  }

  return { pares };
}

function medir(operacion, servicio, metodo, ruta, cuerpo, validar) {
  const etiquetas = {
    servicio,
    operacion,
    fase: 'medicion',
  };

  const respuesta = http.request(
    metodo,
    urls[servicio] + ruta,
    cuerpo === null ? null : JSON.stringify(cuerpo),
    {
      tags: etiquetas,
      headers: cuerpo === null
        ? {}
        : { 'Content-Type': 'application/json' },
      timeout: '15s',
      redirects: 0,
      responseCallback: http.expectedStatuses(200),
    }
  );

  check(respuesta, {
    [operacion + ': HTTP 200']: (r) => r.status === 200,
    [operacion + ': contenido correcto']: (r) => {
      try {
        return validar(r);
      } catch (_) {
        return false;
      }
    },
  }, etiquetas);

  // Modera el ritmo de solicitudes entre operaciones.
  sleep(1);
}

export default function (datos) {
  const par = datos.pares[
    (__VU - 1 + __ITER) % datos.pares.length
  ];

  const validarProyectos = (respuesta) => {
    const lista = respuesta.json();

    return Array.isArray(lista) &&
      lista.every((p) => p && idValido(p.id_proyecto)) &&
      lista.some((p) => p.id_proyecto === par.idProyecto);
  };

  medir(
    'pagina_inicio', 'cliente', 'GET', '/', null,
    (r) => r.body.includes('id="ingresar"')
  );

  medir(
    'pagina_login', 'cliente', 'GET', '/login', null,
    (r) => r.body.includes('id="exampleInputEmail1"') &&
      r.body.includes('id="exampleInputPassword1"')
  );

  medir(
    'proyectos_cliente', 'cliente', 'POST',
    '/consultarProyectos', null, validarProyectos
  );

  medir(
    'tareas_cliente', 'cliente', 'POST',
    '/obtenerTareas', { id_proyecto: par.idProyecto },
    (r) => {
      const lista = r.json();

      return Array.isArray(lista) &&
        lista.every((t) =>
          t && idValido(t.id_tarea) &&
          t.id_proyecto === par.idProyecto
        ) &&
        lista.some((t) => t.id_tarea === par.idTarea);
    }
  );

  medir(
    'comentarios_cliente', 'cliente', 'POST',
    '/obtenerComentarios', { id_tarea: par.idTarea },
    (r) => {
      const lista = r.json();

      return Array.isArray(lista) &&
        lista.every((c) =>
          c && idValido(c.id_comentario) &&
          c.id_tarea === par.idTarea
        );
    }
  );

  medir(
    'proyectos_api', 'api', 'POST',
    '/buscarProyectos', null, validarProyectos
  );
}