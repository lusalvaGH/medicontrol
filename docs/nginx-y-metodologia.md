# MediControl: por qué usamos Nginx y qué metodología seguimos

## 1. Nginx

### Respuesta corta

**Sí, lo necesitamos, pero solo para la versión que se ejecuta con Docker** (`docker compose up`, en http://localhost:8080).
Para programar en la computadora no hace falta: ese trabajo lo hace el servidor de desarrollo de Vite.

### Qué problema resuelve

El frontend es una aplicación React. Al compilarla (`npm run build`) queda una carpeta `dist/` con
archivos estáticos: un `index.html`, JavaScript y CSS. Esos archivos no se sirven solos: alguien
tiene que entregarlos al navegador. Además, la aplicación necesita hablar con la API de NestJS. Nginx
se encarga de las dos cosas desde un mismo lugar.

En `frontend/nginx.conf` Nginx cumple cinco funciones:

| Función | Qué hace | Por qué importa en MediControl |
|---|---|---|
| Servir la aplicación | Entrega el React compilado desde `/usr/share/nginx/html` | Es un servidor web liviano y pensado para archivos estáticos; NestJS queda solo para la API |
| Proxy inverso de `/api` | Reenvía `/api/...` a `http://backend:3000` por la red interna de Docker | El navegador ve **un solo origen** (`localhost:8080`). Así la cookie de sesión y el token CSRF funcionan sin configurar CORS |
| Proteger el backend | El backend no publica ningún puerto (`compose.yaml` no tiene `ports` en `backend`) | Desde afuera solo se llega a la API pasando por Nginx |
| Rutas de React | `try_files $uri /index.html` | Si alguien recarga `/recepcion/agenda`, Nginx devuelve la aplicación y React muestra la pantalla, en vez de un 404 |
| Seguridad y caché | Agrega `X-Frame-Options`, `X-Content-Type-Options` y `Referrer-Policy`, oculta la versión (`server_tokens off`), limita el tamaño de los pedidos a 1 MB y guarda en caché los archivos de `/assets/` | Protege contra clickjacking y lectura errónea de archivos, y la aplicación carga más rápido |

La imagen usada es `nginx-unprivileged`: Nginx corre sin permisos de administrador, en el puerto 8080.

### Cómo se relacionan las piezas

```
Navegador ──► Nginx (contenedor frontend, puerto 8080)
                ├── /            → archivos de React
                └── /api/...     → backend NestJS (puerto 3000, solo red interna)
                                        └── MariaDB (solo red interna)
```

En desarrollo, el esquema es el mismo, pero Vite (puerto 5173) ocupa el lugar de Nginx:
`vite.config.ts` reenvía `/api` al backend de la misma manera.

### ¿Se podría prescindir de Nginx?

Se podría hacer que NestJS también entregue los archivos de React, pero mezclaría dos
responsabilidades en el mismo proceso y habría que reimplementar a mano la caché, las cabeceras y
las rutas de React. Nginx es la herramienta estándar para eso y ya resuelve todo con un archivo de
configuración corto.

### Qué no hace en este proyecto

No hay HTTPS ni balanceo de carga: el entorno Docker es para demostración local y solo escucha en
`127.0.0.1`. En un despliegue real, Nginx sería justamente el lugar donde se agrega el certificado
HTTPS, sin tocar el backend.

## 2. Metodología: desarrollo incremental

### Qué es

El sistema se construye en **incrementos**: entregas parciales que funcionan y agregan una parte del
producto sobre lo que ya estaba. Cada incremento pasa por análisis, diseño, programación y pruebas, y
termina con algo que se puede usar y mostrar. Lo que se aprende en un incremento ajusta el siguiente.

### Cómo lo aplicamos

Cada incremento se trabajó en su propia rama de Git y se integró a `main` con un pull request. El
historial del repositorio muestra la secuencia:

| Fecha | Incremento | Qué agregó |
|---|---|---|
| Agosto 2026 | Base | Base de datos, inicio de sesión y autorización por roles, paneles de médico y recepción (PR #1) |
| Octubre 2026 | Agenda | Calendarios de turnos: vistas Día, Semana y Mes (PR #2) |
| Octubre 2026 | Turnos | API de turnos, vistas conectadas a datos reales, login único |
| Noviembre 2026 | Cuentas | Limpieza de maquetas (PR #4), cambio de contraseña y gestión de usuarios (PR #5) |
| Noviembre 2026 | Migración | Paso de PHP a NestJS + React con pruebas automáticas (PR #6) |
| Noviembre 2026 | Cierre | Alta de personal, indicaciones médicas, eliminación controlada de médicos |
| Diciembre 2026 | Orden | Retiro de la versión PHP y orden del repositorio (PR #7) |
| Diciembre 2026 | Paneles | Panel del médico por paciente, detalle de turnos del paciente y ajustes de recepción |

Entre incrementos se revisaba lo hecho y se anotaba lo que faltaba en
`docs/requisitos-pendientes.md`, con prioridades. De esa lista salía el contenido del incremento
siguiente.

### Por qué elegimos incremental

1. **Siempre hubo una versión que funcionaba.** Después de cada incremento se podía mostrar el
   sistema al docente, aunque no estuviera completo.
2. **Los requisitos fueron cambiando.** Las revisiones de las maquetas y las pruebas en el navegador
   mostraron cosas que no estaban previstas, como liberar el horario al cancelar un turno. En cascada
   esos cambios habrían obligado a rehacer etapas cerradas; acá entraban en el próximo incremento.
3. **Se reduce el riesgo.** Lo más importante (inicio de sesión, roles y turnos) se hizo primero. El
   cambio más grande, la migración de PHP a NestJS + React, se hizo con el sistema ya funcionando y
   con pruebas automáticas que comprobaban que se mantuviera el mismo comportamiento.
4. **Se adapta al equipo.** Somos tres integrantes con tiempos de facultad. Las ramas por incremento
   permitieron repartir el trabajo y revisar cada parte antes de integrarla.
5. **Errores detectados temprano.** Cada incremento se probó al terminarlo (pruebas automáticas y
   guía de pruebas manuales), así que los errores aparecían cerca del código que los causaba.

### Por qué no otras metodologías

- **Cascada:** exige definir todos los requisitos al principio y no mostrar nada hasta el final. No
  encajaba con requisitos que se fueron descubriendo.
- **Scrum completo:** necesita roles (Product Owner, Scrum Master), sprints fijos y ceremonias
  diarias. Para un equipo de tres estudiantes es más estructura de la que podíamos sostener. Tomamos
  de los métodos ágiles la idea de entregas frecuentes y revisión, sin toda su organización.
