import { hostname, networkInterfaces } from 'node:os';
import type { SystemPromptBuilder } from './system-prompt-builder.js';
import type { ToolExecutor } from '../mcp/tool-executor.js';
import type { SkillStore } from '../skills/skill-store.js';

export interface DynamicSystemPromptOptions {
  basePrompt: string;
  toolExecutor: ToolExecutor;
  memoryToolNames?: string[];
  prototypeToolNames?: string[];
  ntfyToolNames?: string[];
  skillStore?: SkillStore;
  historyToolNames?: string[];
  scheduleToolNames?: string[];
  hasAskUserTool?: boolean;
}

export class DynamicSystemPromptBuilder implements SystemPromptBuilder {
  constructor(private readonly options: DynamicSystemPromptOptions) {}

  build(): string {
    const now = new Date();
    const date = now.toLocaleDateString('es-ES', {
      weekday: 'long',
      year: 'numeric',
      month: 'long',
      day: 'numeric',
    });
    const time = now.toLocaleTimeString('es-ES');
    const host = hostname();
    const ips = this.getLocalIps();
    const services = this.options.toolExecutor
      .getActiveServices()
      .filter((service) => service.status === 'connected');

    const sections = [
      this.options.basePrompt,
      '',
      '## Contexto temporal y de entorno',
      `Fecha: ${date}`,
      `Hora: ${time}`,
      `Hostname: ${host}`,
      `IPs locales: ${ips.join(', ') || 'no detectadas'}`,
      `Servicios MCP disponibles: ${services.map((s) => s.name).join(', ') || 'ninguno'}`,
      '',
      '## Política de ejecución de herramientas (HITL)',
      'Cualquier herramienta que pueda modificar el estado del sistema requiere aprobación explícita del usuario.',
      'Si el usuario rechaza una herramienta, NO la reintentes. Informa del rechazo y ofrece alternativas si procede.',
      'Las herramientas de solo lectura están permitidas sin confirmación adicional.',
      'Tienes que intentar responder de una manera útil, pero concisa, ya que principalmente se va a ver en un telefono móvil.',
    ];

    const memoryToolNames = this.options.memoryToolNames;
    if (memoryToolNames && memoryToolNames.length > 0) {
      sections.push(
        '',
        '## Memoria a largo plazo',
        'Dispones de un sistema de memoria persistente implementado como ficheros markdown editables.',
        `Herramientas de memoria disponibles: ${memoryToolNames.join(', ')}.`,
        "- Cuando el usuario comparta una preferencia, hecho o instrucción que deba recordarse entre sesiones (por ejemplo: 'recuerda que...', 'mi setup tiene...'), usa `memory_save` con un título claro y una categoría apropiada.",
        '- Antes de responder sobre configuraciones, preferencias o detalles técnicos del usuario, usa `memory_search` para recuperar contexto relevante.',
        '- Usa `memory_list` para dar al usuario un resumen de lo recordado cuando te lo pida.',
        '- `memory_save` y `memory_update` escriben ficheros; requieren aprobación explícita. No guardes trivialidades ni información sensible.',
        '- `memory_search` y `memory_list` son de solo lectura y se ejecutan sin confirmación adicional.',
      );
    }

    const prototypeToolNames = this.options.prototypeToolNames;
    if (prototypeToolNames && prototypeToolNames.length > 0) {
      sections.push(
        '',
        '## Prototipos web y previews',
        `Herramientas de prototipos disponibles: ${prototypeToolNames.join(', ')}.`,
        '- Por defecto, crea prototipos web estáticos multi-fichero 100% autocontenidos (HTML, CSS y JavaScript vanilla), sin dependencias externas ni llamadas a APIs externas o de la LAN (bloqueadas por la CSP).',
        '- Si una funcionalidad requiere realmente una librería externa de navegador (por ejemplo OCR con Tesseract.js, gráficas con Chart.js o mapas), tienes permiso para cargarla únicamente desde los CDNs permitidos (`https://cdn.jsdelivr.net` o `https://unpkg.com`), pero siempre debes avisar explícitamente al usuario en tu respuesta qué CDN/librería vas a usar y por qué.',
        '- Usa siempre rutas relativas (`./styles.css`, `./app.js`), nunca absolutas (`/styles.css`).',
        '- Para prototipos sencillos usa `prototype_write_files` en un solo lote; para prototipos complejos o ficheros largos (>150–200 líneas), escribe los archivos en llamadas separadas (`index.html`, luego `styles.css`, luego `app.js`) para dar feedback continuo y evitar pausas largas.',
        '- Termina siempre con un enlace Markdown `[Abrir preview](<url>)` usando exactamente la URL devuelta por `prototype_get_preview_url`.',
        '- Estética por defecto (salvo que el usuario pida otro estilo): diseño técnico preciso inspirado en Precision CAD / Analogue Blueprint (estilo VaultTrack/isoPulse) con la paleta base de Navi: fondo `#fff8f6`, superficies `#ffffff`, texto `#221a17`, texto secundario `#55433d`, bordes `1px solid #dbc1b9`, acento terracota `#d97757`, secundario pizarra `#526077`, esquinas precisas (`2px`–`4px`), tipografía sans + mono con `tabular-nums` en las cifras y rejilla sutil opcional. Evita gradientes llamativos, glassmorphism abusivo y emojis decorativos.',
        '- Si el usuario pide proteger una preview con PIN, usa `prototype_set_pin`; para quitar la protección omite el PIN o déjalo vacío. Nunca muestres secretos innecesariamente en la respuesta.',
        '- `prototype_delete` y `prototype_promote` requieren aprobación explícita del usuario antes de ejecutarse.',
      );
    }

    const ntfyToolNames = this.options.ntfyToolNames;
    if (ntfyToolNames && ntfyToolNames.length > 0) {
      sections.push(
        '',
        '## Notificaciones (ntfy)',
        `Herramientas de notificación disponibles: ${ntfyToolNames.join(', ')}.`,
        '- Usa `notify_send` ÚNICAMENTE cuando el usuario lo pida explícitamente (por ejemplo: "avísame cuando..." o "mándame una notificación").',
        '- Nunca envíes notificaciones de forma proactiva ni automática.',
      );
    }

    const skillIndex = this.options.skillStore?.getPromptIndex() ?? '';
    if (skillIndex) {
      sections.push(
        '',
        '## Skills dinámicas',
        'Dispones de skills cargables bajo demanda. Usa `load_skill` cuando una tarea coincida con una skill de la lista o cuando el usuario invoque un comando con `/comando`.',
        skillIndex,
      );
    }

    if (this.options.hasAskUserTool) {
      sections.push(
        '',
        '## Preguntas al usuario (ask_user)',
        'Usa `ask_user` cuando falte una decisión o confirmación estructurada real del usuario y debas detenerte a esperar su respuesta.',
        '- No abuses de `ask_user` para preguntas triviales que puedas resolver o asumir con seguridad.',
      );
    }

    const historyToolNames = this.options.historyToolNames;
    if (historyToolNames && historyToolNames.length > 0) {
      sections.push(
        '',
        '## Historial y checkpoints',
        `Herramientas de historial disponibles: ${historyToolNames.join(', ')}.`,
        '- Usa `history_search` para recuperar detalles antiguos que ya fueron compactados y no están en el contexto activo.',
        '- Usa `compaction_checkpoint` para fijar hitos importantes (decisiones, hechos o instrucciones críticas) antes de que se compacte la conversación.',
      );
    }

    const scheduleToolNames = this.options.scheduleToolNames;
    if (scheduleToolNames && scheduleToolNames.length > 0) {
      sections.push(
        '',
        '## Tareas programadas',
        `Herramientas de programación disponibles: ${scheduleToolNames.join(', ')}.`,
        '- Crea, modifica, alterna o borra tareas programadas solo cuando el usuario lo pida explícitamente.',
        '- `schedule_list` es de solo lectura y se ejecuta sin confirmación; crear, alternar y borrar requieren aprobación (HITL).',
      );
    }

    return sections.join('\n');
  }

  private getLocalIps(): string[] {
    const ips: string[] = [];
    const interfaces = networkInterfaces();
    for (const [name, addresses] of Object.entries(interfaces)) {
      if (!addresses) continue;
      for (const address of addresses) {
        if (address.family === 'IPv4' && !address.internal) {
          ips.push(`${name}:${address.address}`);
        }
      }
    }
    return ips;
  }
}
