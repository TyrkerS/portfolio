/* ==========================================================================
   DATOS DEL PORTFOLIO  —  ✏️  EDITA SOLO ESTE ARCHIVO
   --------------------------------------------------------------------------
   · Todo el mundo del juego se genera a partir de estos datos.
   · Añade o quita proyectos y el mapa se recoloca solo (1 a 10 proyectos).
   · building: estilo del edificio de cada proyecto:
       "datacenter" | "shop" | "lab" | "library" | "workshop" | "observatory"
   · color: color del tejado / acento del edificio (opcional).
   · sign: texto corto del cartel del edificio (opcional, máx. ~14 letras).
   · image: captura del proyecto (opcional). Se muestra convertida a ASCII.
   ========================================================================== */

window.PORTFOLIO = {
  seed: 2026, // cambia este número para generar otro mapa distinto

  profile: {
    name: "Tu Nombre",
    role: "Ingeniero Informático",
    tagline: "Full-stack · Sistemas · IA",
    location: "Madrid, España",
    available: true, // muestra "Disponible para trabajar"
    about:
      "Ingeniero informático al que le gusta construir cosas que funcionan de verdad: " +
      "desde backends que aguantan carga hasta interfaces que da gusto usar. " +
      "Disfruto entendiendo los problemas de raíz, escribiendo código limpio y aprendiendo tecnologías nuevas.",
    skills: [
      "JavaScript", "TypeScript", "Python", "Java", "C++", "SQL",
      "React", "Node.js", "Spring", "Docker", "Kubernetes", "AWS",
      "Linux", "Git", "CI/CD", "PyTorch"
    ],
    experience: [
      { role: "Desarrollador Full-Stack", company: "Empresa Ejemplo S.L.", period: "2024 — Actualidad",
        desc: "APIs REST en Node.js, front en React y despliegue en AWS." },
      { role: "Becario de Ingeniería", company: "Otra Empresa", period: "2023 — 2024",
        desc: "Automatización de pruebas y pipelines de CI/CD." }
    ],
    education: [
      { title: "Grado en Ingeniería Informática", place: "Universidad Ejemplo", period: "2019 — 2023" }
    ],
    links: {
      github: "https://github.com/tu-usuario",
      linkedin: "https://www.linkedin.com/in/tu-usuario",
      email: "tu.email@ejemplo.com",
      cv: "cv.pdf" // pon tu CV en la carpeta raíz con este nombre
    }
  },

  projects: [
    {
      id: "monitor-iot",
      title: "Monitorización IoT",
      sign: "IOT·MONITOR",
      tagline: "Plataforma de telemetría en tiempo real para 2.000 sensores.",
      year: "2025",
      role: "Backend & DevOps",
      building: "datacenter",
      color: "#3fbf7f",
      stack: ["Python", "MQTT", "InfluxDB", "Grafana", "Docker"],
      description:
        "Sistema que recoge, almacena y visualiza datos de sensores industriales. " +
        "Incluye alertas configurables y paneles en tiempo real.",
      highlights: [
        "Ingesta de ~50k mensajes/minuto con latencia < 200 ms",
        "Alertas por umbral y detección de anomalías",
        "Despliegue reproducible con Docker Compose"
      ],
      links: { code: "https://github.com/tu-usuario/monitor-iot", demo: "" },
      image: ""
    },
    {
      id: "ecommerce",
      title: "Tienda Online Full-Stack",
      sign: "TIENDA",
      tagline: "E-commerce completo con pagos, carrito y panel de administración.",
      year: "2024",
      role: "Full-Stack",
      building: "shop",
      color: "#e0645a",
      stack: ["React", "Node.js", "PostgreSQL", "Stripe", "Redis"],
      description:
        "Aplicación web de comercio electrónico con catálogo, búsqueda, carrito persistente, " +
        "pasarela de pago y un panel para gestionar pedidos e inventario.",
      highlights: [
        "Checkout con Stripe y webhooks",
        "Caché con Redis: páginas de producto 4× más rápidas",
        "Tests end-to-end con Playwright"
      ],
      links: { code: "https://github.com/tu-usuario/ecommerce", demo: "https://ejemplo.com" },
      image: ""
    },
    {
      id: "vision-ia",
      title: "Clasificador con IA",
      tagline: "Red neuronal que clasifica imágenes médicas con un 94% de precisión.",
      year: "2024",
      role: "Machine Learning",
      building: "lab",
      color: "#8a6cff",
      stack: ["Python", "PyTorch", "FastAPI", "ONNX"],
      description:
        "Modelo de visión por computador entrenado con transfer learning y servido mediante una API. " +
        "Proyecto de fin de grado.",
      highlights: [
        "94% de precisión en el conjunto de test",
        "Inferencia optimizada con ONNX (×3 más rápida)",
        "API documentada con OpenAPI"
      ],
      links: { code: "https://github.com/tu-usuario/vision-ia", demo: "" },
      image: ""
    },
    {
      id: "compilador",
      title: "Compilador MiniLang",
      sign: "COMPILADOR",
      tagline: "Compilador de un lenguaje propio a código máquina vía LLVM.",
      year: "2023",
      role: "Sistemas",
      building: "library",
      color: "#d9a441",
      stack: ["C++", "LLVM", "Flex", "Bison"],
      description:
        "Lenguaje de programación sencillo con tipado estático, funciones y estructuras. " +
        "Incluye analizador léxico, sintáctico, semántico y generación de código.",
      highlights: [
        "Front-end completo: léxico, sintaxis y tipos",
        "Generación de IR de LLVM y optimizaciones",
        "Mensajes de error con línea y columna"
      ],
      links: { code: "https://github.com/tu-usuario/minilang", demo: "" },
      image: ""
    },
    {
      id: "motor-2d",
      title: "Motor de Juegos 2D",
      sign: "ENGINE 2D",
      tagline: "Motor ligero con físicas, ECS y editor de niveles.",
      year: "2023",
      role: "Gráficos",
      building: "workshop",
      color: "#e08a3c",
      stack: ["C#", "OpenGL", "ECS", "ImGui"],
      description:
        "Motor de videojuegos 2D construido desde cero con arquitectura Entity-Component-System, " +
        "físicas básicas y un editor visual.",
      highlights: [
        "Renderizado por lotes: 10.000 sprites a 60 FPS",
        "Detección de colisiones con quadtree",
        "Editor de niveles integrado"
      ],
      links: { code: "https://github.com/tu-usuario/motor-2d", demo: "" },
      image: ""
    },
    {
      id: "rutas-app",
      title: "App de Rutas",
      tagline: "App móvil para planificar rutas de montaña sin conexión.",
      year: "2022",
      role: "Móvil",
      building: "observatory",
      color: "#4aa3df",
      stack: ["Kotlin", "Jetpack Compose", "Room", "OpenStreetMap"],
      description:
        "Aplicación Android para crear, guardar y seguir rutas de senderismo con mapas offline y estadísticas.",
      highlights: [
        "Mapas offline con OpenStreetMap",
        "Seguimiento GPS con bajo consumo de batería",
        "+1.000 descargas en Google Play"
      ],
      links: { code: "https://github.com/tu-usuario/rutas-app", demo: "" },
      image: ""
    }
  ]
};
