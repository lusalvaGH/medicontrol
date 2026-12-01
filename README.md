# MediControl - Sistema de gestión de turnos médicos

Sistema web para administrar turnos médicos con tres roles: **Recepción**, **Médico** y **Paciente**.

- **Frontend:** React 19 + TypeScript + Vite, servido por Nginx.
- **Backend:** API REST en NestJS 11 + TypeScript, con SQL explícito sobre `mysql2`.
- **Base de datos:** MariaDB 10.4.32 (`medicontrol_local` en Docker), con migraciones versionadas.
- **Entorno:** Docker Compose levanta los tres servicios en `http://localhost:8080`.

## Cómo ejecutarlo

| Guía | Para qué |
|---|---|
| [docs/instalacion-docker.md](docs/instalacion-docker.md) | Instalación completa con Docker Desktop (Windows + WSL 2) |
| [docs/GUIA_INSTALACION_COMPANERO.md](docs/GUIA_INSTALACION_COMPANERO.md) | Guía rápida, paso a paso, para instalarlo en otra computadora |
| [docs/GUIA_PRUEBAS_MANUALES_MEDICONTROL.md](docs/GUIA_PRUEBAS_MANUALES_MEDICONTROL.md) | Pruebas manuales de los tres roles |

Resumen: copiar `.env.example` como `.env`, completar las claves y ejecutar `docker compose up -d --build`.

## Estructura del repositorio

```text
medicontrol/
├── frontend/       # Aplicación React (pantallas, servicios de la API, pruebas con Vitest, Nginx)
├── backend/        # API NestJS (módulos, reglas de negocio, pruebas con Jest)
│   ├── migraciones/    # Migraciones SQL versionadas (se aplican solas al iniciar el contenedor)
│   └── scripts/        # Cuentas iniciales y datos de demostración
├── docker/
│   └── mariadb/        # Esquema inicial que MariaDB carga en una base nueva
├── database/       # SQL de la versión anterior: datos de demostración usados por las pruebas (preparar-base)
├── docs/           # Guías de instalación, pruebas, migración y requisitos
├── compose.yaml    # Servicios mariadb, backend y frontend
└── .env.example    # Variables de entorno de ejemplo (el .env real no se sube)
```

## Documentación técnica

- [docs/migracion-nestjs.md](docs/migracion-nestjs.md): arquitectura, rutas de la API, seguridad, decisiones técnicas y estado por etapa.
- [docs/migracion-datos.md](docs/migracion-datos.md): migraciones de la base, bases protegidas e importación de datos desde la versión anterior.
- [docs/requisitos-pendientes.md](docs/requisitos-pendientes.md): requisitos relevados sobre la versión anterior.

## Versión anterior (PHP)

MediControl empezó como una aplicación PHP + MySQL para XAMPP. Esa versión ya no forma parte de
este repositorio: se puede consultar en el historial de Git (último commit que la incluye:
`8643224`, en `main`). Su base `medicontrol_db` no se modifica; el importador del backend solo la
lee para trasladar los datos (ver [docs/migracion-datos.md](docs/migracion-datos.md)).
