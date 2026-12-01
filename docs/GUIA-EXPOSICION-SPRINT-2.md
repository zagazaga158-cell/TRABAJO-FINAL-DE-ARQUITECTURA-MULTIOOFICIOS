# 🎓 Guía Visual de Exposición — SPRINT 2: Implementación y Validación de la Arquitectura

<p align="center">
  <strong>TrabajaYa Perú (<code>conectaoficios</code>)</strong><br/>
  <em>Monolito Modular en Capas · Clean Architecture · PostgreSQL 16 + Render · OpenAPI 3.0 / Swagger · Jest 60/60 (94.97% Cobertura) · Carga Progresiva 2,000 VUs</em>
</p>

<p align="center">
  <img alt="Arquitectura" src="https://img.shields.io/badge/Arquitectura-Clean%20Architecture-f59e0b?style=for-the-badge" />
  <img alt="Estilo" src="https://img.shields.io/badge/Estilo-Monolito%20Modular-0284c7?style=for-the-badge" />
  <img alt="Base de Datos" src="https://img.shields.io/badge/PostgreSQL-16%20%2B%20pg%20Pool-336791?style=for-the-badge" />
  <img alt="Deploy" src="https://img.shields.io/badge/Deploy-Render%20%2B%20Docker-46e3b7?style=for-the-badge" />
  <img alt="OpenAPI" src="https://img.shields.io/badge/OpenAPI-3.0.3%20%2F%20Swagger-10b981?style=for-the-badge" />
  <img alt="Jest" src="https://img.shields.io/badge/Jest-60%2F60%20Passed-16a34a?style=for-the-badge" />
  <img alt="Cobertura" src="https://img.shields.io/badge/Cobertura-94.97%25-22c55e?style=for-the-badge" />
  <img alt="Carga" src="https://img.shields.io/badge/Carga%20k6-Hasta%202%2C000%20VUs-8b5cf6?style=for-the-badge" />
</p>

> [!IMPORTANT]
> **Objetivo del Sprint 2:** Demostrar que la arquitectura diseñada en el Sprint 1 fue llevada fielmente a código funcional full-stack (con persistencia real en **PostgreSQL 16**, despliegue en **Render** con dominio **`trabajaya-ya.bid`**), documentada con **OpenAPI/Swagger** y **Postman**, protegida con **60 pruebas automatizadas + cobertura V8 en Jest**, **Playwright E2E** y **GitHub Actions CI/CD**, y validada cuantitativamente hasta **2,000 usuarios virtuales concurrentes**.

---

## 📑 Índice Rápido para la Exposición

1. [Resumen Ejecutivo, Herramientas Utilizadas y Stack Tecnológico](#1-resumen-ejecutivo-del-proyecto)
2. [Estilo Arquitectónico — Monolito Modular en Capas](#2-estilo-arquitectónico--monolito-modular-en-capas)
3. [Patrón Arquitectónico — Clean Architecture en Código Real](#3-patrón-arquitectónico--clean-architecture-en-código-real)
4. [Especificaciones SDD, Criterios de Aceptación y Tareas Técnicas](#4-especificaciones-sdd-criterios-de-aceptación-y-tareas-técnicas)
5. [Endpoints REST + Documentación OpenAPI 3.0 / Swagger UI](#5-endpoints-rest--documentación-openapi-30--swagger-ui)
6. [Análisis de Base de Datos (PostgreSQL 16 + Migración) y Estrategia de Caché](#6-análisis-de-base-de-datos-y-estrategia-de-caché)
7. [Principios SOLID y Patrones de Diseño Aplicados](#7-principios-solid-y-patrones-de-diseño-aplicados)
8. [Pruebas Automatizadas con Jest, Cobertura y CI/CD (GitHub Actions)](#8-pruebas-automatizadas-con-jest-cobertura-y-cicd-github-actions)
9. [Validación de Atributos de Calidad — k6 (2,000 VUs) y Postman](#9-validación-de-atributos-de-calidad--k6-2000-vus-y-postman)
10. [Guion de Demostración en Vivo (4 Minutos)](#10-guion-de-demostración-en-vivo-4-minutos)
11. [Banco de Preguntas del Docente y Respuestas Clave](#11-banco-de-preguntas-del-docente-y-respuestas-clave)

---

## 1. Resumen Ejecutivo del Proyecto

**TrabajaYa Perú** es una plataforma web nacional de servicios multioficios certificados (**25 regiones, 196 provincias y 1,878 distritos del Perú**, 4 grupos y 14 especialidades) que resuelve la informalidad y desconfianza mediante:
- **Custodia Fiduciaria (Escrow):** Tarifa Cliente = `Precio Base + 10% Garantía` + `18% IGV`, con máquina de estados de 6 fases.
- **Expediente de Cumplimiento Legal de 5 Bloques** (Ley N.º 29733): identidad, RUC/SUNAT, antecedentes 3/3, certificaciones SENATI/SENCICO/CAPECO y contratos firmados.
- **Pasarela Culqi Perú (`PEN`):** pagos con tarjeta y Yape/Plin (API v2 o Sandbox auditado).
- **Despacho Automático en 3 Canales:** Chat Directo WebSocket (`/ws/chat`), Correo (SMTP/Webhook) y WhatsApp (Meta Cloud API/Webhook).
- **Persistencia Real + Despliegue Cloud:** Adaptadores **PostgreSQL 16 (`pg`)** con pool TLS y migrador idempotente desde JSON, empaquetado con **esbuild + Docker** y desplegado en **Render** bajo el dominio **`trabajaya-ya.bid`** (`api.trabajaya-ya.bid`).

| Entregable del Sprint 2 | Estado | Evidencia en este Repositorio |
| :--- | :---: | :--- |
| Código fuente organizado según la arquitectura propuesta | ✅ **100%** | `server/domain/`, `server/application/`, `server/infrastructure/`, `server/presentation/`, `src/domain/`, `src/config/api.ts` |
| Primera versión funcional full-stack + persistencia PostgreSQL | ✅ **100%** | React 19 + Express + WebSocket + PostgreSQL 16 ([`postgresRepositories.ts`](../server/infrastructure/persistence/postgresRepositories.ts)) + Render (`trabajaya-ya.bid`) |
| Documentación de API mediante OpenAPI / Swagger | ✅ **100%** | [`docs/openapi.json`](./openapi.json) · Swagger UI interactivo en `GET /api-docs` y `GET /api/openapi.json` |
| Pruebas automatizadas con Jest y reporte de cobertura | ✅ **100%** | **10/10 suites · 60/60 pruebas** · **94.97% Statements/Lines, 94.59% Functions, 74.57% Branches** ([`jest.config.cjs`](../jest.config.cjs)) |
| Evidencias y resultados de validación de atributos de calidad | ✅ **100%** | [`docs/evidencias/load-2000vu-results.json`](./evidencias/load-2000vu-results.json) · [`stress-2000vu.k6.js`](../tests/load/stress-2000vu.k6.js) · [Colección Postman](./postman/TrabajaYa-Peru.postman_collection.json) |

### 🧰 Mapa de Herramientas Utilizadas por Fase de Ingeniería

Esta tabla resume **todas las herramientas usadas** durante el desarrollo, pruebas, despliegue y documentación del Sprint 2, con su evidencia directa en el repositorio:

| Fase del Ciclo de Vida | Herramientas Utilizadas | Para Qué se Usó en TrabajaYa Perú | Evidencia en el Proyecto |
| :--- | :--- | :--- | :--- |
| **1. Diseño, Modelado y SDD** | **Markdown**, **Gherkin (`Given/When/Then`)**, **Mermaid.js**, **Modelo C4** | Especificación formal *Spec-Driven Development* (Constitución, contratos, escenarios de aceptación), diagramas C4 (Niveles 1–4), secuencia y flujo. | [`docs/sdd/`](./sdd/README.md), [`docs/04-modelo-c4/`](./04-modelo-c4/Nivel1-DiagramadeContextodelSistema.md), [`docs/trabajo-final/`](./trabajo-final/15-INFORME-FINAL.md) |
| **2. Desarrollo Frontend (SPA)** | **React 19**, **TypeScript 5.9**, **Vite 8**, **Tailwind CSS v4**, **Lucide React**, **Motion** | Interfaz SPA responsiva con *Code Splitting* (`React.lazy` + `manualChunks`), diseño modular por vistas, iconografía, animaciones y conector centralizado API/WS (`VITE_API_URL`). | `src/components/`, `src/context/`, [`src/config/api.ts`](../src/config/api.ts), [`vite.config.ts`](../vite.config.ts) |
| **3. Desarrollo Backend (API y Tiempo Real)** | **Node.js 22 LTS**, **Express 4**, **CORS (`cors`)**, **WebSocket (`ws`)**, **esbuild**, **tsx**, **Nodemailer**, **dotenv** | Monolito Modular en Clean Architecture, 12 endpoints REST, CORS por *whitelist* (`trabajaya-ya.bid`), chat `/ws/chat`, compilación a `dist/server.mjs` con `esbuild`, correos SMTP y variables `.env`. | [`server.ts`](../server.ts), `server/`, [`Dockerfile`](../Dockerfile), [`.env.example`](../.env.example) |
| **4. Base de Datos, Migración y Caché** | **PostgreSQL 16**, **`pg` (`node-postgres`)**, **PgBouncer**, **Caché LRU/TTL + ETag**, **Redis 7**, **JSON/localStorage** | Repositorios SQL ACID parametrizados con pool TLS, 4 scripts SQL (índices parciales/GIN, particiones, `FOR UPDATE`, seeds demo/prod), migrador idempotente JSON→PG (`--dry-run`), caché RAM (`99.98%` Hit Ratio) y Redis/PgBouncer para escala horizontal. | [`postgresPool.ts`](../server/infrastructure/persistence/postgresPool.ts), [`postgresRepositories.ts`](../server/infrastructure/persistence/postgresRepositories.ts), [`migrate-json-to-postgres.ts`](../scripts/migrate-json-to-postgres.ts), [`database/`](../database/README.md), [`lruTtlCache.ts`](../server/infrastructure/cache/lruTtlCache.ts) |
| **5. Documentación y Contratos API** | **OpenAPI 3.0.3**, **Swagger UI (`swagger-ui-express`)**, **Postman** | Contrato estándar exportado en JSON, consola interactiva `/api-docs` (*Try it out*) y colección Postman con aserciones `pm.test` de atributos de calidad. | [`server/infrastructure/docs/openapi.ts`](../server/infrastructure/docs/openapi.ts), [`docs/openapi.json`](./openapi.json), [`docs/postman/`](./postman/TrabajaYa-Peru.postman_collection.json) |
| **6. Pruebas Automatizadas y Calidad** | **Jest 30** (+ cobertura **V8** + transformador **esbuild**), **Supertest**, **Playwright (Chromium)**, **TypeScript (`tsc --noEmit`)**, **`npm audit`** | **60 pruebas** unitarias e integración (`94.97%` cobertura) incluyendo repositorios PostgreSQL, migración y seguridad de seeds; **6 pruebas E2E** en navegador real (desktop y móvil); tipado estricto y auditoría de dependencias. | [`jest.config.cjs`](../jest.config.cjs), `tests/unit/`, `tests/integration/`, `tests/e2e/`, [`playwright.config.ts`](../playwright.config.ts) |
| **7. Pruebas de Carga y Rendimiento** | **k6** + **Benchmark Progresivo TypeScript (`tsx`)** | Validación progresiva desde `10` hasta **`2,000 VUs`** (Smoke, Carga Base, Media, Alta Demanda, Estrés Severo y Pico Máximo) con métricas `RPS`, `p50/p95/p99`, memoria RSS y `Cache Hit Ratio`. | [`tests/load/stress-2000vu.k6.js`](../tests/load/stress-2000vu.k6.js), [`tests/load/run-load-benchmark.ts`](../tests/load/run-load-benchmark.ts), [`docs/evidencias/load-2000vu-results.json`](./evidencias/load-2000vu-results.json) |
| **8. Integraciones y Pasarelas Externas** | **Culqi Perú** (Checkout v4 + API v2 / Sandbox), **Meta WhatsApp Cloud API v20**, **Google Maps / GPS**, **`@google/genai`** | Cobros en Soles (`PEN`) con tarjeta/Yape sin exponer secretos, despacho automático por WhatsApp, geolocalización de visitas y SDK Gemini preparado. | [`culqiGateway.ts`](../server/infrastructure/gateways/culqiGateway.ts), [`notificationDispatcher.ts`](../server/infrastructure/gateways/notificationDispatcher.ts) |
| **9. Contenedores, Cloud, DNS y CI/CD** | **Git & GitHub**, **GitHub Actions** (`ci.yml`, `cd.yml`, `revision.yml`), **GHCR**, **Docker** (multi-stage), **Docker Compose**, **Render** (Web + PostgreSQL), **Nginx 1.27**, **Cloudflare DNS/CDN/WAF**, **Dominio `trabajaya-ya.bid`** | Control de versiones, pipelines CI/CD automatizados con artefactos, empaquetado inmutable non-root, despliegue real en **Render** conectado a `trabajaya-ya.bid` / `api.trabajaya-ya.bid`, balanceo `least_conn` y CDN/WAF perimetral. | [`.github/workflows/ci.yml`](../.github/workflows/ci.yml), [`cd.yml`](../.github/workflows/cd.yml), [`revision.yml`](../.github/workflows/revision.yml), [`Dockerfile`](../Dockerfile), [`docker-compose.yml`](../docker-compose.yml), [`infra/nginx.conf`](../infra/nginx.conf) |

### 🛠️ Stack Tecnológico Resumido por Capa

| Categoría | Tecnologías y Versiones Clave | Uso Exacto en TrabajaYa Perú |
| :--- | :--- | :--- |
| **Frontend (UI)** | **React 19**, **TypeScript 5.9**, **Vite 8**, **Tailwind CSS v4**, **Lucide React**, **Motion** | SPA responsiva con *Code Splitting* (`React.lazy` + `manualChunks`), diseño modular, íconos, animaciones y resolución dinámica de API/WSS (`src/config/api.ts`). |
| **Backend (API / Tiempo Real)** | **Node.js 22**, **Express 4**, **`cors`**, **WebSocket (`ws`)**, **esbuild**, **tsx**, **Nodemailer**, **dotenv** | Monolito Modular en Clean Architecture (`server/` + `server.ts`), 12 endpoints REST, chat en vivo (`/ws/chat`), bundle ESM (`dist/server.mjs`) y correo SMTP. |
| **Base de Datos y Caché** | **PostgreSQL 16** + **`pg` (`node-postgres`)**, **PgBouncer**, **Caché LRU/TTL + ETag**, **Redis 7**, JSON/localStorage *(pruebas/fallback local)* | Persistencia dual intercambiable (`PostgresRepositories` ↔ `JsonRepositories`), migración idempotente, índices GIN + particiones + `FOR UPDATE` y `LruTtlCache` (`99.98%` Hit Ratio). |
| **Documentación de API** | **OpenAPI 3.0.3**, **Swagger UI (`swagger-ui-express`)**, **Postman** | Documentación interactiva en `/api-docs`, especificación en `docs/openapi.json` y colección Postman con pruebas automáticas `pm.test`. |
| **Pruebas y Carga** | **Jest 30** (+ cobertura **V8** + **esbuild**), **Supertest**, **Playwright (Chromium)**, **k6** | 60 pruebas unitarias/integración con `94.97%` cobertura, 6 E2E en navegador real y simulación progresiva hasta **2,000 VUs**. |
| **Cloud, DevOps e Infra** | **Render** (Web + PostgreSQL), **Docker** (multi-stage), **Docker Compose**, **Nginx 1.27**, **GitHub Actions (CI/CD)**, **GHCR**, **Cloudflare DNS/CDN**, **Dominio `trabajaya-ya.bid`** | Despliegue cloud en Render (`trabajaya-ya.bid` / `api.trabajaya-ya.bid`), contenedores *stateless*, balanceo `least_conn`, 3 workflows CI/CD y seguridad perimetral. |
| **Integraciones Externas** | **Culqi Perú** (Checkout v4 + API v2 / Sandbox), **Meta WhatsApp Cloud API v20**, **Google Maps / GPS**, **`@google/genai`** *(preparado)* | Pagos en Soles (`PEN`) con tarjeta/Yape, despacho automático por WhatsApp, geolocalización de visitas y SDK de IA preparado. |

### 💻 Lenguajes de Programación y Especificación

| Lenguaje | Extensiones | Rol en el Proyecto | Dónde se Usa |
| :--- | :---: | :--- | :--- |
| **TypeScript** *(Principal)* | `.ts`, `.tsx` | **Lenguaje Full-Stack principal:** Frontend (React 19), Backend Clean Architecture (Express/WS/PostgreSQL), migrador JSON→PG y pruebas (Jest, Playwright, benchmark 2,000 VUs). | `src/`, `server/`, `server.ts`, `scripts/`, `tests/unit/`, `tests/integration/`, `tests/e2e/` |
| **JavaScript** | `.js`, `.cjs` | Scripts oficiales de pruebas de carga **k6** y configuración/transformador `esbuild` de **Jest**. | `tests/load/*.k6.js`, `jest.config.cjs`, `jest.esbuild-transformer.cjs` |
| **SQL / PL/pgSQL** | `.sql` | Esquema relacional PostgreSQL 16, índices (parciales y GIN), particionamiento, vista materializada, `FOR UPDATE`, alineación de chat/pagos y seeds segregados (demo vs. prod). | `database/01_schema.sql` … `04_align_chat_payment_dispatch.sql` |
| **HTML5 / CSS3** | `.html`, `.css` | Punto de entrada web y estilos base con **Tailwind CSS v4**. | `index.html`, `src/index.css` |
| **YAML / JSON / INI / Conf** | `.yml`, `.json`, `.ini`, `.conf` | Pipelines CI/CD (GitHub Actions), Docker Compose, contratos **OpenAPI 3.0.3**, colección **Postman**, **PgBouncer**, **Nginx** y evidencias de carga. | `.github/workflows/`, `docker-compose.yml`, `docs/openapi.json`, `docs/postman/`, `infra/` |
| **Markdown + Gherkin / Mermaid** | `.md` | Especificaciones **SDD** (`Given/When/Then`), diagramas C4/secuencia y documentación técnica. | `docs/sdd/`, `docs/04-modelo-c4/`, `docs/trabajo-final/`, `README.md` |

> [!TIP]
> **Qué decir si el profesor pregunta qué herramientas corren en local vs. producción:**
> *"En desarrollo local y en las pruebas aisladas (`npm run dev`, Jest, Playwright, benchmark 2,000 VUs) podemos trabajar de forma autónoma con React 19 + Vite 8 + Express + WebSocket + Swagger UI + Caché LRU/TTL + repositorios JSON. En producción (desplegado en **Render** bajo **`trabajaya-ya.bid`** y **`api.trabajaya-ya.bid`**), el backend se compila con `esbuild` a `dist/server.mjs` dentro de un **Docker multi-stage**, activa automáticamente **PostgreSQL 16 (`pg` Pool + TLS)** al detectar `DATABASE_URL`, y deja listos **PgBouncer**, **Redis 7**, **Nginx 1.27** y **Cloudflare** para escalado horizontal multi-réplica."*

---

## 2. Estilo Arquitectónico — Monolito Modular en Capas

**¿Por qué Monolito Modular y no Microservicios desde el día 1?**
- El negocio exige consistencia estricta en reservas de turnos y custodia Escrow sin complejidad de transacciones distribuidas (Sagas) ni latencia de red entre servicios.
- Sin embargo, cada módulo tiene fronteras limpias y el contenedor ([`Dockerfile`](../Dockerfile)) es **stateless-ready**, preparado para desplegarse en **Render** y escalar horizontalmente con **Nginx (`least_conn`) + múltiples réplicas Node.js + Redis 7 + PgBouncer + PostgreSQL 16** ([`docker-compose.yml`](../docker-compose.yml)).

```mermaid
flowchart LR
    U(["Usuarios Web / Móvil\n25 Regiones del Perú"]) --> CDN["Cloudflare DNS / CDN + WAF\n(trabajaya-ya.bid)"]
    CDN --> LB["Nginx Load Balancer / Render Edge\n(least_conn + WS Upgrade)"]
    LB --> A1["Réplica app-1\nMonolito Modular (dist/server.mjs)"]
    LB --> A2["Réplica app-2\nMonolito Modular (dist/server.mjs)"]
    A1 & A2 --> R[("Redis 7\nCaché + Locks + PubSub")]
    A1 & A2 --> PGB["PgBouncer\n(2,000 -> 40 conns)"]
    PGB --> PG[("PostgreSQL 16\nACID + Índices + Particiones")]
```

---

## 3. Patrón Arquitectónico — Clean Architecture en Código Real

La regla central de **Clean Architecture** es la **Regla de Dependencia**: **el Dominio (centro) nunca depende de Express, React, `pg`, archivos JSON ni pasarelas externas.**

```mermaid
flowchart TB
    subgraph L4["Capa 4 — Presentación (server/presentation + src/components)"]
        API["apiRoutes.ts (12 Endpoints REST + Swagger UI)"]
        MW["securityAndRateLimit.ts (Cabeceras + Rate Limit L7 + CORS)"]
        WS["chatSocketServer.ts (WebSocket /ws/chat + Origin Check)"]
        UI["SPA React 19 + Tailwind CSS v4 + src/config/api.ts"]
    end

    subgraph L2["Capa 2 — Aplicación (server/application)"]
        UC1["catalogUseCases.ts\nListApprovedServices · GetServiceById · QuoteEscrow"]
        UC2["paymentUseCases.ts\nGetCulqiConfig · ListTransactions · ProcessCharge"]
        UC3["chatUseCases.ts\nListConversations · EnsureConversation · SendMessage"]
        UC4["dispatchUseCases.ts\nDispatchOrderNotifications (3 Canales)"]
    end

    subgraph L1["Capa 1 — Dominio Puro (server/domain + src/domain)"]
        DOM["entities.ts + businessRules.ts\nEscrow 10% · IGV 18% · DNI/CE · RBAC · State Machine"]
        PORTS["ports.ts (Interfaces DIP/ISP)\nCacheStore · ChatRepository · PaymentGateway · NotificationDispatcher"]
    end

    subgraph L3["Capa 3 — Infraestructura (server/infrastructure)"]
        CACHE["cache/lruTtlCache.ts (LRU O(1) + TTL + ETag)"]
        REPO["persistence/postgresRepositories.ts + postgresPool.ts\n↔ jsonRepositories.ts (Intercambiables vía DIP)"]
        GW["gateways/culqiGateway.ts & notificationDispatcher.ts"]
        DOC["docs/openapi.ts (OpenAPI 3.0.3)"]
    end

    L4 --> L2
    L2 --> L1
    L3 -. "Implementa puertos" .-> PORTS
```

### Recorrido real de una petición (`POST /api/payments/culqi/charge`)

```mermaid
sequenceDiagram
    autonumber
    actor Cliente
    participant MW as Presentación (CORS + RateLimit + apiRoutes)
    participant UC as Aplicación (ProcessCulqiChargeUseCase)
    participant DOM as Dominio (validateCulqiChargeBody)
    participant GW as Infraestructura (CulqiPaymentGateway)
    participant REPO as Infraestructura (Postgres / Json CulqiTxRepo)
    participant CACHE as Infraestructura (LruTtlCache)

    Cliente->>MW: POST /api/payments/culqi/charge
    MW->>UC: execute(body)
    UC->>DOM: Validar token, email y monto >= 100 céntimos
    DOM-->>UC: OK (CulqiChargeInput)
    UC->>GW: charge(input) [API v2 o Sandbox]
    GW-->>UC: CulqiTransactionRecord (PAID)
    UC->>REPO: save(transaction) [PostgreSQL 16 o JSON]
    UC->>CACHE: del('culqi:transactions') [Invalidación inmediata]
    UC-->>MW: 200 OK { ok: true, transaction }
    MW-->>Cliente: Respuesta JSON auditada
```

> [!TIP]
> **Frase clave para la exposición:** *"El archivo [`server.ts`](../server.ts) es únicamente un Composition Root: ensambla e inyecta las dependencias hacia los casos de uso —eligiendo `Postgres*Repository` o `Json*Repository` según la configuración del entorno—. Ningún caso de uso en `server/application/` importa Express, `pg` ni `fs`."*

---

## 4. Especificaciones SDD, Criterios de Aceptación y Tareas Técnicas

Todo el ciclo de ingeniería está documentado bajo **Spec-Driven Development (SDD)** en [`docs/sdd/`](./sdd/README.md):

| Documento SDD | Qué aporta al Sprint 2 |
| :--- | :--- |
| [`00-CONSTITUCION-SDD.md`](./sdd/00-CONSTITUCION-SDD.md) | Invariantes no negociables (`I1` Admin único, `I2` Tarifa + 10%, `I4` Bloqueo `GUEST`, `I5` Secretos fuera del cliente). |
| [`02-MODELO-DE-DATOS-Y-DOMINIO.md`](./sdd/02-MODELO-DE-DATOS-Y-DOMINIO.md) | 17 entidades de dominio, 14 oficios y estados de ciclo de vida. |
| [`03-CONTRATOS-API-Y-EVENTOS.md`](./sdd/03-CONTRATOS-API-Y-EVENTOS.md) | Contratos REST, WebSocket `/ws/chat` y referencia a OpenAPI/Swagger. |
| [`04-ESPECIFICACIONES-FUNCIONALES-MODULOS.md`](./sdd/04-ESPECIFICACIONES-FUNCIONALES-MODULOS.md) | Requisitos funcionales + **Criterios de Aceptación en formato Gherkin (`Given / When / Then`)** para los 9 módulos. |
| [`05-PLAN-TECNICO-TAREAS-Y-MATRIZ-VERIFICACION.md`](./sdd/05-PLAN-TECNICO-TAREAS-Y-MATRIZ-VERIFICACION.md) | **Matriz de trazabilidad** (Requisito ↔ Archivo ↔ Prueba), auditoría de brechas (`GAP-01`–`GAP-08`) y **Tareas Técnicas (`T1.1`–`T4.4`)**. |

---

## 5. Endpoints REST + Documentación OpenAPI 3.0 / Swagger UI

- **Swagger UI interactivo (Local):** `http://localhost:3000/api-docs` · **(Producción Render):** `https://api.trabajaya-ya.bid/api-docs`
- **Especificación OpenAPI 3.0.3 JSON:** `http://localhost:3000/api/openapi.json` y [`docs/openapi.json`](./openapi.json)

| Método | Ruta | Propósito | Caché / Seguridad |
| :---: | :--- | :--- | :--- |
| `GET` | `/api/health` | Estado operativo, arquitectura activa, backend de almacenamiento (`postgresql`/`json`) y `SELECT 1` con latencia BD | Sin rate-limit (`503` si falla BD) |
| `GET` | `/api/cache/stats` | Métricas en vivo (`hits`, `misses`, `hitRatio`) | `Cache-Control: no-store` |
| `GET` | `/api/services` | Catálogo aprobado (`PRO > DESTACADO > BASICO`) + filtros | Cache-Aside `60s` + `ETag`/`304` |
| `GET` | `/api/services/:id` | Detalle de servicio aprobado (`404` si no existe) | Cache-Aside `60s` + `ETag`/`304` |
| `POST` | `/api/escrow/quote` | Cotización autoritativa (10% garantía + 18% IGV) | Validación estricta `400` |
| `GET` | `/api/payments/culqi/config` | Configuración pública Culqi (sin `secretKey`) | Cache-Aside `60s` + `ETag`/`304` |
| `GET` | `/api/payments/culqi/transactions` | Ledger histórico de pagos Culqi | Cache-Aside `30s` + `ETag`/`304` |
| `POST` | `/api/payments/culqi/charge` | Cargo Culqi v2 / Sandbox + persistencia | Invalida `culqi:transactions` |
| `GET` | `/api/chat/conversations` | Hilos visibles según RBAC (`ADMIN`, `USUARIO`, `GUEST`) | Cache-Aside `15s` + `ETag`/`304` |
| `POST` | `/api/chat/conversations/ensure` | Crea/enriquece hilo + broadcast WS | Invalida prefijo `chat:conv:` |
| `POST` | `/api/chat/messages` | Envía mensaje idempotente + broadcast WS | Bloqueo `401` a `GUEST` |
| `POST` | `/api/notifications/dispatch-order` | Despacho automático 3 canales (Chat + SMTP + WA) | Auditoría persistida (PostgreSQL / JSON) |

---

## 6. Análisis de Base de Datos y Estrategia de Caché

### Base de Datos Real y Escalable (PostgreSQL 16 + `pg` Pool + Migración Segura + PgBouncer)
Documentado en [`09-ESCALABILIDAD-BASE-DE-DATOS.md`](./trabajo-final/09-ESCALABILIDAD-BASE-DE-DATOS.md), modelado en SQL en [`database/`](../database/README.md) e **integrado en el backend en producción** mediante [`postgresPool.ts`](../server/infrastructure/persistence/postgresPool.ts) y [`postgresRepositories.ts`](../server/infrastructure/persistence/postgresRepositories.ts):

1. **Integridad ACID y Reglas en BD (`01_schema.sql` + `04_align_chat_payment_dispatch.sql`):** 14 tablas en 3FN, columnas generadas (`garantia_monto`, `tarifa_cliente`), índice único parcial `uq_single_admin_only` que impide más de un `ADMIN` y tablas alineadas para chat, transacciones Culqi y bitácora de despacho.
2. **Índices de Alto Rendimiento (`02_indexes_and_scalability.sql`):**
   - Índice compuesto parcial `idx_services_catalogo_aprobado` (`WHERE estado_publicacion = 'APROBADO'`).
   - Índice **GIN** (`to_tsvector('spanish', ...)`) para búsqueda textual rápida sin `LIKE '%...%'`.
3. **Concurrencia sin doble reserva:** `sp_reservar_turno_atomico` con bloqueo pesimista `SELECT ... FOR UPDATE`.
4. **Seeds Seguros y Migración Idempotente:**
   - Separación explícita entre [`03_seed_demo.sql`](../database/03_seed_demo.sql) y [`03_seed_production.sql`](../database/03_seed_production.sql) (validada por [`seedSecurity.test.ts`](../tests/unit/seedSecurity.test.ts) para evitar contraseñas débiles en producción).
   - Script [`scripts/migrate-json-to-postgres.ts`](../scripts/migrate-json-to-postgres.ts): migración transaccional (`BEGIN`/`COMMIT`/`ROLLBACK`) e idempotente (`ON CONFLICT ... DO NOTHING`) con soporte `--dry-run`, verificada con pruebas unitarias ([`migrateJsonToPostgres.test.ts`](../tests/unit/migrateJsonToPostgres.test.ts)).
5. **Crecimiento y Connection Pooling:** particionamiento mensual (`PARTITION BY RANGE`), vista materializada (`mv_admin_billetera_kpis`), pool `pg` con TLS automático para Render (`*.render.com`) y **PgBouncer** ([`infra/pgbouncer.ini`](../infra/pgbouncer.ini)) multiplexando `2,000` conexiones cliente sobre `40` conexiones reales.

### Estrategia de Caché Multi-Nivel (Implementada en Código)
Documentada en [`11-IMPLEMENTACION-CACHE.md`](./trabajo-final/11-IMPLEMENTACION-CACHE.md) e implementada en [`lruTtlCache.ts`](../server/infrastructure/cache/lruTtlCache.ts):
- **Política LRU $O(1)$ + TTL:** expulsa automáticamente la entrada menos usada al alcanzar capacidad y vence claves por tiempo de vida (`60s` / `30s` / `15s`).
- **Revalidación HTTP (`ETag` / `304 Not Modified`):** huella SHA-1 por recurso para ahorrar ancho de banda.
- **Consistencia fuerte por invalidación:** toda escritura invalida de inmediato sus claves (`del` o `invalidateByPrefix`).
- **Resultado real medido bajo 2,000 VUs:** **`99.98%` Cache Hit Ratio** (`17,101` aciertos vs `3` fallos).

---

## 7. Principios SOLID y Patrones de Diseño Aplicados

| Principio SOLID | Aplicación Concreta en TrabajaYa Perú | Evidencia en Código |
| :--- | :--- | :--- |
| **S — Single Responsibility** | Cada caso de uso, repositorio y adaptador tiene una única responsabilidad. | `QuoteEscrowUseCase`, `LruTtlCache`, `CulqiPaymentGateway`, `PostgresChatRepository` |
| **O — Open / Closed** | Conmutar de JSON a PostgreSQL 16, de Culqi Sandbox a Producción o de LRU a Redis sin modificar casos de uso. | `server/infrastructure/persistence/`, `server/infrastructure/gateways/`, `server/domain/ports.ts` |
| **L — Liskov Substitution** | `PostgresChatRepository` y `JsonChatRepository` (igual que `LruTtlCache` y `RedisCacheStore`) cumplen idénticamente el mismo puerto del dominio. | `server/domain/ports.ts`, `postgresRepositories.ts`, `jsonRepositories.ts` |
| **I — Interface Segregation** | Puertos pequeños y específicos en vez de interfaces monolíticas. | `CacheStore`, `ChatRepository`, `CulqiTransactionRepository`, `DispatchLogRepository`, `PaymentGateway`, `NotificationDispatcher` |
| **D — Dependency Inversion** | Los casos de uso dependen solo de interfaces, verificable mediante mocks unitarios y el intercambio real JSON ↔ PostgreSQL en `server.ts`. | [`tests/unit/server.useCases.test.ts`](../tests/unit/server.useCases.test.ts), [`tests/unit/postgresRepositories.test.ts`](../tests/unit/postgresRepositories.test.ts) |

**Patrones de Diseño verificables:** *Factory* (`createAppServer`), *Repository* (`Postgres*` / `Json*`), *Adapter* (`CulqiPaymentGateway`, `MultiChannelNotificationDispatcher`), *Cache-Aside*, *State Machine* (6 estados Escrow), *Observer / Pub-Sub* (`/ws/chat`), *Chain of Responsibility / Fallback* (despacho en 3 canales) e *Idempotency Key* (`messageId` y `ON CONFLICT DO NOTHING`).

---

## 8. Pruebas Automatizadas con Jest, Cobertura y CI/CD (GitHub Actions)

### Suite Jest + Reporte de Cobertura (`npm run test:coverage`)

| Métrica de Cobertura (Jest 30 + V8 + esbuild) | Resultado Real | Umbral Mínimo | Estado |
| :--- | :---: | :---: | :---: |
| **Test Suites** | **`10 / 10`** (`9` unitarias + `1` integración) | 100% | ✅ Aprobado |
| **Casos de Prueba** | **`60 / 60`** (`48` unitarias + `12` integración en `1.73 s`) | 100% | ✅ Aprobado |
| **Statements (Sentencias)** | **`94.97%`** (`6,035 / 6,354`) | `>= 80%` | ✅ Aprobado |
| **Lines (Líneas)** | **`94.97%`** (`6,035 / 6,354`) | `>= 80%` | ✅ Aprobado |
| **Functions (Funciones)** | **`94.59%`** (`175 / 185`) | `>= 80%` | ✅ Aprobado |
| **Branches (Ramas)** | **`74.57%`** (`487 / 653`) | `>= 65%` | ✅ Aprobado |

> [!NOTE]
> Las 3 nuevas suites agregadas al integrar PostgreSQL validan seguridad de repositorios SQL ([`postgresRepositories.test.ts`](../tests/unit/postgresRepositories.test.ts)), migración idempotente JSON→PG ([`migrateJsonToPostgres.test.ts`](../tests/unit/migrateJsonToPostgres.test.ts)) y seguridad de scripts semilla ([`seedSecurity.test.ts`](../tests/unit/seedSecurity.test.ts)). El reporte interactivo se genera en `coverage/lcov-report/index.html` y se sube como artefacto en GitHub Actions.

### Flujo Automatizado CI/CD (GitHub Actions — 3 Workflows)

- **[`ci.yml`](../.github/workflows/ci.yml):** Validación integral de calidad, cobertura, rendimiento (2,000 VUs), build, E2E y Docker.
- **[`cd.yml`](../.github/workflows/cd.yml):** Publicación de imagen inmutable en **GHCR** (`ghcr.io`), despliegue Staging → Producción y purga selectiva en **Cloudflare CDN**.
- **[`revision.yml`](../.github/workflows/revision.yml):** Revisión rápida en cada `push`/`PR` a `main` con TypeScript, Jest + Coverage, Build y auditoría de seguridad **`npm audit`**.

```mermaid
flowchart LR
    PUSH["git push / PR\n(main, develop)"] --> LINT["1. tsc --noEmit\n(0 errores)"]
    LINT --> JEST["2. Jest + Coverage\n(60/60 · 94.97%)"]
    JEST --> LOAD["3. Carga 2,000 VUs\n(Evidencia JSON)"]
    LOAD --> BUILD["4. Vite + esbuild\n(dist/ + server.mjs)"]
    BUILD --> E2E["5. Playwright E2E\n(6/6 Chromium)"]
    BUILD --> DOCKER["6. Docker Multi-Stage\n+ GHCR / Render"]
```

---

## 9. Validación de Atributos de Calidad — k6 (2,000 VUs) y Postman

### Glosario rápido para explicar las métricas al jurado
- **VU (*Virtual User*):** usuario simulado enviando solicitudes concurrentes al servidor.
- **RPS (*Requests/sec*):** capacidad de procesamiento del servidor por segundo.
- **`p95` / `p99`:** el 95% (o 99%) de las peticiones respondió en ese tiempo o menos.
- **`Cache Hit Ratio`:** porcentaje de lecturas atendidas directamente desde memoria RAM.

### Resultados Reales de Simulación Progresiva hasta 2,000 VUs

Ejecutado con `npm run test:load` (espejo de [`tests/load/stress-2000vu.k6.js`](../tests/load/stress-2000vu.k6.js)) → evidencia real en [`docs/evidencias/load-2000vu-results.json`](./evidencias/load-2000vu-results.json):

| Etapa Progresiva | VUs | Total Req. | Errores (%) | Throughput (RPS) | `p50` | **`p95`** | **`p99`** | Memoria RSS | Estado |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| 1. Smoke | `10` | `101` | `0.00%` | `1,262.5 req/s` | `3.49 ms` | **`33.68 ms`** | `34.21 ms` | `77.9 MB` | ✅ |
| 2. Carga Base | `100` | `810` | `0.00%` | `4,050.0 req/s` | `22.99 ms` | **`48.17 ms`** | `68.56 ms` | `87.0 MB` | ✅ |
| 3. Carga Media | `500` | `3,050` | `0.79%` | `5,980.4 req/s` | `68.92 ms` | **`138.65 ms`** | `179.08 ms` | `126.6 MB` | ✅ |
| 4. Alta Demanda | `1,000` | `5,100` | `0.47%` | `7,183.1 req/s` | `130.35 ms` | **`169.68 ms`** | `192.50 ms` | `153.6 MB` | ✅ |
| 5. Estrés Severo | `1,500` | `6,150` | `0.39%` | `7,884.6 req/s` | `173.82 ms` | **`216.72 ms`** | `236.04 ms` | `207.9 MB` | ✅ |
| **6. Pico Máximo** | **`2,000`** | **`8,200`** | **`0.29%`** | **`7,961.2 req/s`** | `229.86 ms` | **`279.10 ms`** | **`295.97 ms`** | `228.0 MB` | ✅ |

```mermaid
xychart-beta
    title "Escalado Progresivo (10 -> 2,000 VUs): Throughput (RPS)"
    x-axis ["10 VUs", "100 VUs", "500 VUs", "1000 VUs", "1500 VUs", "2000 VUs"]
    y-axis "Requests por Segundo (RPS)" 0 --> 8500
    bar [1262, 4050, 5980, 7183, 7885, 7961]
    line [1262, 4050, 5980, 7183, 7885, 7961]
```

### Validación Cruzada de los 5 Escenarios del Sprint 1

| Escenario | Atributo | Herramienta de Validación | Resultado Demostrado |
| :--- | :--- | :--- | :--- |
| **EQ-01** | Rendimiento y Caché | `k6` + `npm run test:load` + Postman + Jest `IT-11` | `p95 = 48.17 ms` (100 VUs), `p95 = 279.10 ms` (2,000 VUs), `99.98%` Cache Hit, `304 Not Modified`. |
| **EQ-02** | Disponibilidad y Resiliencia | Jest `IT-09`, `IT-10` + Postman + Healthcheck (`GET /api/health` con check BD) | `100%` entrega Chat In-App + WebSocket aun sin credenciales SMTP/WhatsApp; `Graceful Shutdown` (`SIGTERM`) cerrando sockets y pool PostgreSQL. |
| **EQ-03** | Escalabilidad hasta 2,000 VUs | `stress-2000vu.k6.js` + `run-load-benchmark.ts` + Docker/Nginx/Render | `7,961.2 RPS` con `0.29%` error y `228 MB` RSS en 1 réplica; multi-réplica en `docker-compose.yml` + despliegue cloud en Render. |
| **EQ-04** | Seguridad y Privacidad | Jest `IT-04`, `IT-07`, `IT-08`, `IT-12`, `seedSecurity.test.ts`, `postgresRepositories.test.ts` + CORS + Postman + Playwright E2E + `npm audit` | `0` secretos expuestos, `401` a `GUEST`, RBAC estricto, CORS restringido a `trabajaya-ya.bid`, consultas SQL parametrizadas y Rate Limiting L7 `429`. |
| **EQ-05** | Mantenibilidad | `tsc --noEmit` + Jest + GitHub Actions CI (`ci.yml`, `revision.yml`) | `0` errores TypeScript, `94.97%` cobertura (`60/60`), Clean Architecture intercambiable (JSON ↔ PostgreSQL) y pipelines automatizados. |

- **Colección Postman importable:** [`docs/postman/TrabajaYa-Peru.postman_collection.json`](./postman/TrabajaYa-Peru.postman_collection.json) (incluye scripts automáticos `pm.test` para todos los escenarios).

---

## 10. Guion de Demostración en Vivo (4 Minutos)

| Minuto | Qué hacer en pantalla | Comando / URL | Qué destacar al profesor |
| :---: | :--- | :--- | :--- |
| **0:00 – 0:45** | Mostrar capas Clean Architecture y herramientas | Explorador `server/` + `server.ts` + `Dockerfile` | Separación real `domain/`, `application/`, `infrastructure/` (`postgresRepositories.ts` ↔ `jsonRepositories.ts`), `presentation/` y empaquetado `esbuild` + Docker para Render. |
| **0:45 – 1:30** | Correr Jest + Cobertura | `npm run test:coverage` | **10/10 suites · 60/60 aprobadas** en `< 2 s`, **94.97%** cobertura y abrir `coverage/lcov-report/index.html`. |
| **1:30 – 2:15** | Correr carga hasta 2,000 VUs | `npm run test:load` | Tabla real de `10` hasta `2,000 VUs`, **`7,961 RPS`**, `p95 = 279 ms`, `99.98%` Cache Hit. |
| **2:15 – 4:00** | App funcional + Modal Sprint 2 + Swagger | `npm run dev` → `http://localhost:3000` (o producción `https://trabajaya-ya.bid`), Footer → *Sprint 2 · Swagger & 2,000 VUs*, y `/api-docs` | Probar en vivo `POST /api/escrow/quote`, `GET /api/health` y `GET /api/services` (`MISS` → `HIT`) en Swagger UI (**en local Windows usar siempre `localhost`, no `0.0.0.0`**). |

---

## 11. Banco de Preguntas del Docente y Respuestas Clave

<details>
<summary><strong>1. ¿Cómo demuestran que aplicaron Clean Architecture y no es solo un diagrama?</strong></summary>

En `server/application/` ningún caso de uso importa `express`, `pg` ni `fs`. La prueba práctica doble está en: (1) [`tests/unit/server.useCases.test.ts`](../tests/unit/server.useCases.test.ts), donde `ProcessCulqiChargeUseCase` se prueba inyectando puertos *mock* sin red ni disco; y (2) la migración real a **PostgreSQL 16** en [`postgresRepositories.ts`](../server/infrastructure/persistence/postgresRepositories.ts), que reemplazó los repositorios JSON en producción sin tocar una sola línea de lógica de dominio.
</details>

<details>
<summary><strong>2. ¿Cómo pasaron de archivos JSON a PostgreSQL 16 en Render sin romper las pruebas ni perder datos?</strong></summary>

Gracias a los puertos de **Clean Architecture** (`ChatRepository`, `CulqiTransactionRepository`, `DispatchLogRepository`), `server.ts` activa automáticamente `Postgres*Repository` con pool TLS (`pg`) cuando existe `DATABASE_URL` (producción en Render) y mantiene `Json*Repository` cuando se indica `dataDir` aislado (pruebas/benchmarks). Además construimos [`scripts/migrate-json-to-postgres.ts`](../scripts/migrate-json-to-postgres.ts), un migrador transaccional e idempotente (`ON CONFLICT ... DO NOTHING`) con modo `--dry-run` y pruebas unitarias dedicadas.
</details>

<details>
<summary><strong>3. ¿Por qué aparece 0.29% de errores al llegar a 500–2,000 VUs y cómo se elimina en producción?</strong></summary>

Son 24 conexiones rechazadas de 8,200 (`0.29%`, muy por debajo del límite de `2%`) causadas por el límite de sockets TCP simultáneos de una sola instancia local en Windows. Eso justifica con evidencia cuantitativa el uso de **Nginx `least_conn` + múltiples réplicas Node.js + Redis 7 + PgBouncer** configurado en [`docker-compose.yml`](../docker-compose.yml).
</details>

<details>
<summary><strong>4. ¿Por qué la caché actual es en memoria si el diagrama incluye Redis 7?</strong></summary>

`LruTtlCache` implementa la interfaz `CacheStore` (`server/domain/ports.ts`). Gracias a **LSP y DIP**, permite correr pruebas locales y de CI determinísticas con `99.98%` de Hit Ratio sin dependencias externas, y en despliegue multi-réplica solo se conecta un adaptador `RedisCacheStore` al Redis 7 ya aprovisionado en `docker-compose.yml` sin modificar un solo controlador.
</details>

<details>
<summary><strong>5. ¿Qué herramientas garantizan que futuros cambios no rompan la arquitectura ni las reglas Escrow?</strong></summary>

Los 3 workflows de **GitHub Actions** ([`ci.yml`](../.github/workflows/ci.yml), [`cd.yml`](../.github/workflows/cd.yml) y [`revision.yml`](../.github/workflows/revision.yml)), que ejecutan automáticamente `tsc --noEmit`, **Jest 30** con umbrales mínimos de cobertura, `npm audit`, la validación progresiva de **2,000 VUs**, el build de **Vite + esbuild**, las 6 pruebas E2E en **Playwright** y la verificación del **Docker multi-stage** ante cada `push` o Pull Request.
</details>
