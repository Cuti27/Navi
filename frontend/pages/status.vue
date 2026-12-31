<script setup lang="ts">
import { ArrowLeft, RefreshCw } from 'lucide-vue-next';
import { Button } from '@/components/ui/button';
import { ScrollArea } from '@/components/ui/scroll-area';
import type { McpService, McpTool, ProvidersStatus, SkillSummary } from '~/lib/types';

const api = useNaviApi();
const router = useRouter();

const providers = ref<ProvidersStatus | null>(null);
const mcpServices = ref<McpService[]>([]);
const mcpTools = ref<McpTool[]>([]);
const skills = ref<SkillSummary[]>([]);
const isLoading = ref(true);
const error = ref('');
const skillsError = ref('');
const isReloadingSkills = ref(false);
const reloadSkillsError = ref('');
const toolErrors = ref<Record<string, string>>({});
const pendingTools = ref<Record<string, boolean>>({});

async function loadSkillsList() {
  try {
    const result = await api.getSkills?.();
    if (result) {
      skills.value = result.skills ?? [];
    }
    skillsError.value = '';
  } catch (err) {
    console.error(err);
    skillsError.value = 'No se pudieron cargar las skills. Inténtalo de nuevo.';
  }
}

async function loadStatus() {
  isLoading.value = true;
  error.value = '';
  const skillsPromise = loadSkillsList();
  try {
    const [providersStatus, services, tools] = await Promise.all([
      api.getProvidersStatus(),
      api.getMcpServices(),
      api.getMcpTools(),
    ]);
    providers.value = providersStatus;
    mcpServices.value = services;
    mcpTools.value = tools;
    toolErrors.value = {};
  } catch (err) {
    console.error(err);
    error.value = 'No se pudo cargar el estado del sistema. Inténtalo de nuevo.';
  } finally {
    await skillsPromise;
    isLoading.value = false;
  }
}

async function reloadSkills() {
  if (isReloadingSkills.value) return;
  isReloadingSkills.value = true;
  reloadSkillsError.value = '';
  try {
    const result = await api.reloadSkills?.();
    if (result) {
      skills.value = result.skills ?? [];
      skillsError.value = '';
    }
  } catch (err) {
    console.error(err);
    reloadSkillsError.value = 'No se pudieron recargar las skills. Inténtalo de nuevo.';
  } finally {
    isReloadingSkills.value = false;
  }
}

function hasServiceRules(service: McpService): boolean {
  const rules = service.rules;
  if (!rules) return false;
  return (
    (rules.allowTools?.length ?? 0) > 0 ||
    (rules.denyTools?.length ?? 0) > 0 ||
    (rules.autoApproveTools?.length ?? 0) > 0
  );
}

function goHome() {
  router.push('/');
}

function serviceDotClass(status: McpService['status']): string {
  switch (status) {
    case 'connected':
      return 'bg-emerald-600';
    case 'connecting':
      return 'bg-amber-500 animate-pulse';
    case 'error':
      return 'bg-destructive';
    case 'disabled':
    default:
      return 'bg-muted-foreground/50';
  }
}

function setToolEnabled(name: string, enabled: boolean) {
  mcpTools.value = mcpTools.value.map((tool) => (tool.name === name ? { ...tool, enabled } : tool));
}

function clearToolError(name: string) {
  if (!toolErrors.value[name]) return;
  const next = { ...toolErrors.value };
  delete next[name];
  toolErrors.value = next;
}

async function toggleTool(tool: McpTool) {
  const nextEnabled = !tool.enabled;
  const previousEnabled = tool.enabled;
  clearToolError(tool.name);
  pendingTools.value = { ...pendingTools.value, [tool.name]: true };
  setToolEnabled(tool.name, nextEnabled);
  try {
    const updated = await api.toggleMcpTool(tool.name, nextEnabled);
    setToolEnabled(tool.name, updated?.enabled ?? nextEnabled);
  } catch (err) {
    console.error(err);
    setToolEnabled(tool.name, previousEnabled);
    toolErrors.value = {
      ...toolErrors.value,
      [tool.name]: 'No se pudo actualizar la herramienta. Inténtalo de nuevo.',
    };
  } finally {
    pendingTools.value = { ...pendingTools.value, [tool.name]: false };
  }
}

onMounted(() => {
  void loadStatus();
});
</script>

<template>
  <div
    data-testid="status-page"
    class="blueprint-grid flex h-dvh max-w-full min-w-0 flex-col overflow-hidden text-foreground"
  >
    <header class="shrink-0 border-b border-border bg-card pt-safe">
      <div class="flex min-w-0 items-center gap-2 px-3 py-2 md:px-6">
        <Button variant="ghost" size="icon" class="shrink-0" aria-label="Volver" @click="goHome">
          <ArrowLeft class="h-5 w-5" />
        </Button>
        <div class="min-w-0 flex-1">
          <p class="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
            SYSTEM // TELEMETRY
          </p>
          <h1 class="headline-md truncate">Estado</h1>
        </div>
        <Button
          variant="outline"
          size="sm"
          :disabled="isLoading"
          aria-label="Refrescar estado"
          @click="loadStatus"
        >
          <RefreshCw class="h-4 w-4" :class="{ 'animate-spin': isLoading }" />
          <span class="hidden sm:inline">Refrescar</span>
        </Button>
      </div>
    </header>

    <ScrollArea class="min-h-0 min-w-0 flex-1">
      <div class="mx-auto w-full max-w-3xl min-w-0 p-4 pb-safe md:p-6">
        <div
          v-if="isLoading"
          data-testid="status-loading"
          class="flex flex-col items-center justify-center gap-3 py-16 text-muted-foreground"
        >
          <RefreshCw class="h-6 w-6 animate-spin text-primary" />
          <p class="mono-ui">Cargando telemetría...</p>
        </div>

        <div
          v-else-if="error"
          data-testid="status-error"
          role="alert"
          class="tech-panel flex min-w-0 flex-col gap-3 border-destructive/30 p-4"
        >
          <p class="body-sm font-medium text-destructive">{{ error }}</p>
          <div>
            <Button variant="outline" size="sm" @click="loadStatus">
              <RefreshCw class="h-4 w-4" />
              Reintentar
            </Button>
          </div>
        </div>

        <div v-else-if="providers" class="flex min-w-0 flex-col gap-4">
          <!-- Modelos de IA -->
          <section data-testid="status-models" class="tech-panel min-w-0 p-4">
            <h2 class="label-caps text-muted-foreground">Modelos de IA</h2>
            <div class="mt-3 grid min-w-0 grid-cols-1 gap-2">
              <article
                data-testid="provider-assistant"
                class="min-w-0 rounded-[4px] border border-border bg-background p-3"
              >
                <div class="flex min-w-0 items-center justify-between gap-2">
                  <span
                    class="font-mono text-[10px] uppercase tracking-wider text-muted-foreground"
                  >
                    Assistant
                  </span>
                  <span class="font-mono text-[10px] uppercase tracking-wider text-primary">
                    {{ providers.assistant.provider }}
                  </span>
                </div>
                <p class="mt-1 font-mono text-sm break-all tabular-nums">
                  {{ providers.assistant.model }}
                </p>
                <p
                  v-if="providers.assistant.baseUrl"
                  class="mt-1 font-mono text-[10px] break-all text-muted-foreground"
                >
                  {{ providers.assistant.baseUrl }}
                </p>
              </article>

              <article
                data-testid="provider-coder"
                class="min-w-0 rounded-[4px] border border-border bg-background p-3"
              >
                <div class="flex min-w-0 items-center justify-between gap-2">
                  <span
                    class="font-mono text-[10px] uppercase tracking-wider text-muted-foreground"
                  >
                    Coder
                  </span>
                  <span
                    v-if="providers.coder.inherited"
                    data-testid="provider-coder-inherited"
                    class="font-mono text-[10px] uppercase tracking-wider text-muted-foreground"
                  >
                    HEREDADO
                  </span>
                  <span v-else class="font-mono text-[10px] uppercase tracking-wider text-primary">
                    {{ providers.coder.provider }}
                  </span>
                </div>
                <p class="mt-1 font-mono text-sm break-all tabular-nums">
                  {{ providers.coder.model }}
                </p>
                <p
                  v-if="providers.coder.baseUrl"
                  class="mt-1 font-mono text-[10px] break-all text-muted-foreground"
                >
                  {{ providers.coder.baseUrl }}
                </p>
              </article>

              <article
                data-testid="provider-vision"
                class="min-w-0 rounded-[4px] border border-border bg-background p-3"
              >
                <template v-if="providers.vision">
                  <div class="flex min-w-0 items-center justify-between gap-2">
                    <span
                      class="font-mono text-[10px] uppercase tracking-wider text-muted-foreground"
                    >
                      Vision
                    </span>
                    <span
                      v-if="providers.vision.inherited"
                      data-testid="provider-vision-inherited"
                      class="font-mono text-[10px] uppercase tracking-wider text-muted-foreground"
                    >
                      HEREDADO
                    </span>
                    <span
                      v-else
                      class="font-mono text-[10px] uppercase tracking-wider text-primary"
                    >
                      {{ providers.vision.provider }}
                    </span>
                  </div>
                  <p class="mt-1 font-mono text-sm break-all tabular-nums">
                    {{ providers.vision.model }}
                  </p>
                  <p
                    v-if="providers.vision.baseUrl"
                    class="mt-1 font-mono text-[10px] break-all text-muted-foreground"
                  >
                    {{ providers.vision.baseUrl }}
                  </p>
                </template>
                <template v-else>
                  <div class="flex min-w-0 items-center justify-between gap-2">
                    <span
                      class="font-mono text-[10px] uppercase tracking-wider text-muted-foreground"
                    >
                      Vision
                    </span>
                    <span
                      class="font-mono text-[10px] uppercase tracking-wider text-muted-foreground"
                    >
                      SIN CONFIGURAR
                    </span>
                  </div>
                </template>
              </article>

              <article
                data-testid="provider-fallback"
                class="min-w-0 rounded-[4px] border border-border bg-background p-3"
              >
                <template v-if="providers.fallback">
                  <div class="flex min-w-0 items-center justify-between gap-2">
                    <span
                      class="font-mono text-[10px] uppercase tracking-wider text-muted-foreground"
                    >
                      Fallback
                    </span>
                    <span class="font-mono text-[10px] uppercase tracking-wider text-primary">
                      {{ providers.fallback.provider }}
                    </span>
                  </div>
                  <p class="mt-1 font-mono text-sm break-all tabular-nums">
                    {{ providers.fallback.model }}
                  </p>
                  <p
                    v-if="providers.fallback.baseUrl"
                    class="mt-1 font-mono text-[10px] break-all text-muted-foreground"
                  >
                    {{ providers.fallback.baseUrl }}
                  </p>
                </template>
                <template v-else>
                  <div class="flex min-w-0 items-center justify-between gap-2">
                    <span
                      class="font-mono text-[10px] uppercase tracking-wider text-muted-foreground"
                    >
                      Fallback
                    </span>
                    <span
                      data-testid="provider-fallback-unconfigured"
                      class="font-mono text-[10px] uppercase tracking-wider text-muted-foreground"
                    >
                      SIN CONFIGURAR
                    </span>
                  </div>
                </template>
              </article>
            </div>

            <div
              v-if="(providers.selectableModels?.length ?? 0) > 0"
              data-testid="status-selectable-models"
              class="mt-3 min-w-0 rounded-[4px] border border-border bg-background p-3"
            >
              <div class="flex min-w-0 items-center justify-between gap-2">
                <h3 class="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
                  Modelos seleccionables
                </h3>
                <span
                  class="shrink-0 font-mono text-[10px] tracking-wider text-muted-foreground tabular-nums"
                >
                  {{ providers.selectableModels?.length ?? 0 }}
                </span>
              </div>
              <ul class="mt-2 flex min-w-0 flex-col gap-1.5">
                <li
                  v-for="model in providers.selectableModels ?? []"
                  :key="model.id"
                  class="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 font-mono text-[11px]"
                >
                  <span class="min-w-0 break-words text-foreground">{{ model.label }}</span>
                  <span class="min-w-0 break-all text-[10px] text-muted-foreground">
                    {{ model.id }}
                  </span>
                  <span
                    v-if="model.role"
                    class="shrink-0 rounded-[4px] border border-border bg-muted px-1.5 py-0.5 text-[9px] tracking-wider text-muted-foreground uppercase"
                  >
                    {{ model.role }}
                  </span>
                </li>
              </ul>
            </div>
          </section>

          <!-- Voz y notificaciones -->
          <section data-testid="status-voice-notifications" class="tech-panel min-w-0 p-4">
            <h2 class="label-caps text-muted-foreground">Voz y Notificaciones</h2>
            <div class="mt-3 grid min-w-0 grid-cols-1 gap-2">
              <article
                data-testid="status-stt"
                class="min-w-0 rounded-[4px] border border-border bg-background p-3"
              >
                <div class="flex min-w-0 items-center justify-between gap-2">
                  <h3 class="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
                    Transcripción (STT)
                  </h3>
                  <span
                    data-testid="stt-status"
                    class="shrink-0 font-mono text-[10px] uppercase tracking-wider"
                    :class="providers.stt?.enabled ? 'text-emerald-700' : 'text-muted-foreground'"
                  >
                    {{ providers.stt?.enabled ? 'ACTIVO' : 'DESHABILITADO' }}
                  </span>
                </div>
                <template v-if="providers.stt">
                  <p class="mt-2 font-mono text-sm break-all">{{ providers.stt.provider }}</p>
                  <p class="mt-1 font-mono text-xs break-all text-muted-foreground">
                    {{ providers.stt.model ?? '—' }}
                  </p>
                  <div
                    v-if="providers.stt.acceptsRawAudio || (providers.stt.vocabularyCount ?? 0) > 0"
                    class="mt-2 flex min-w-0 flex-wrap items-center gap-1.5"
                  >
                    <span
                      v-if="providers.stt.acceptsRawAudio"
                      data-testid="stt-raw-audio"
                      class="inline-flex items-center rounded-[4px] border border-border bg-muted px-1.5 py-0.5 font-mono text-[10px] tracking-wider text-muted-foreground uppercase"
                    >
                      AUDIO RAW
                    </span>
                    <span
                      v-if="(providers.stt.vocabularyCount ?? 0) > 0"
                      data-testid="stt-vocabulary-badge"
                      class="inline-flex items-center rounded-[4px] border border-border bg-muted px-1.5 py-0.5 font-mono text-[10px] tracking-wider text-muted-foreground uppercase tabular-nums"
                    >
                      VOCABULARIO: {{ providers.stt.vocabularyCount }}
                    </span>
                  </div>
                </template>
              </article>

              <article
                data-testid="status-ntfy"
                class="min-w-0 rounded-[4px] border border-border bg-background p-3"
              >
                <div class="flex min-w-0 items-center justify-between gap-2">
                  <h3 class="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
                    Notificaciones (ntfy)
                  </h3>
                  <span
                    data-testid="ntfy-status"
                    class="shrink-0 font-mono text-[10px] uppercase tracking-wider"
                    :class="providers.ntfy?.enabled ? 'text-emerald-700' : 'text-muted-foreground'"
                  >
                    {{ providers.ntfy?.enabled ? 'ACTIVO' : 'DESHABILITADO' }}
                  </span>
                </div>
                <template v-if="providers.ntfy?.enabled">
                  <p class="mt-2 font-mono text-xs break-all">{{ providers.ntfy.url ?? '—' }}</p>
                  <p class="mt-1 font-mono text-xs break-all text-muted-foreground">
                    topic: {{ providers.ntfy.topic ?? '—' }}
                  </p>
                </template>
                <p class="mt-2 font-mono text-[11px] text-muted-foreground">
                  Solo bajo petición explícita
                </p>
              </article>
            </div>
          </section>

          <!-- Servidores MCP y herramientas -->
          <section data-testid="status-mcp" class="tech-panel min-w-0 p-4">
            <h2 class="label-caps text-muted-foreground">Servidores MCP y Herramientas</h2>

            <div class="mt-3 min-w-0">
              <h3 class="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
                Servidores MCP
              </h3>
              <ul v-if="mcpServices.length > 0" class="mt-2 flex min-w-0 flex-col gap-2">
                <li
                  v-for="service in mcpServices"
                  :key="service.name"
                  :data-testid="`mcp-service-${service.name}`"
                  class="flex min-w-0 items-start justify-between gap-2 rounded-[4px] border border-border bg-background px-3 py-2"
                >
                  <div class="min-w-0 flex-1">
                    <div class="flex min-w-0 items-center gap-2">
                      <span
                        data-testid="mcp-service-dot"
                        class="h-1.5 w-1.5 shrink-0 rounded-full"
                        :class="serviceDotClass(service.status)"
                      />
                      <span class="font-mono text-xs font-medium break-all">
                        {{ service.name }}
                      </span>
                    </div>
                    <p
                      v-if="service.url"
                      class="mt-1 font-mono text-[10px] break-all text-muted-foreground"
                    >
                      {{ service.url }}
                    </p>
                    <p
                      v-if="service.error"
                      class="mt-1 font-mono text-[10px] break-words text-destructive"
                    >
                      {{ service.error }}
                    </p>
                    <div
                      v-if="hasServiceRules(service)"
                      class="mt-2 flex min-w-0 flex-col gap-1 font-mono text-[10px]"
                    >
                      <div
                        v-if="(service.rules?.allowTools?.length ?? 0) > 0"
                        data-testid="mcp-rule-allow"
                        class="flex min-w-0 flex-wrap items-center gap-1"
                      >
                        <span
                          class="shrink-0 rounded-[4px] border border-border bg-muted px-1.5 py-0.5 tracking-wider text-muted-foreground uppercase"
                        >
                          ALLOW
                        </span>
                        <span
                          v-for="pattern in service.rules?.allowTools ?? []"
                          :key="pattern"
                          class="min-w-0 break-all text-foreground/80"
                        >
                          {{ pattern }}
                        </span>
                      </div>
                      <div
                        v-if="(service.rules?.denyTools?.length ?? 0) > 0"
                        data-testid="mcp-rule-deny"
                        class="flex min-w-0 flex-wrap items-center gap-1"
                      >
                        <span
                          class="shrink-0 rounded-[4px] border border-destructive/30 bg-destructive/10 px-1.5 py-0.5 tracking-wider text-destructive uppercase"
                        >
                          DENY
                        </span>
                        <span
                          v-for="pattern in service.rules?.denyTools ?? []"
                          :key="pattern"
                          class="min-w-0 break-all text-foreground/80"
                        >
                          {{ pattern }}
                        </span>
                      </div>
                      <div
                        v-if="(service.rules?.autoApproveTools?.length ?? 0) > 0"
                        data-testid="mcp-rule-auto"
                        class="flex min-w-0 flex-wrap items-center gap-1"
                      >
                        <span
                          class="shrink-0 rounded-[4px] border border-primary/30 bg-primary/10 px-1.5 py-0.5 tracking-wider text-primary uppercase"
                        >
                          AUTO
                        </span>
                        <span
                          v-for="pattern in service.rules?.autoApproveTools ?? []"
                          :key="pattern"
                          class="min-w-0 break-all text-foreground/80"
                        >
                          {{ pattern }}
                        </span>
                      </div>
                    </div>
                  </div>
                  <span
                    class="shrink-0 font-mono text-[10px] uppercase tracking-wider text-muted-foreground"
                  >
                    {{ service.status.toUpperCase() }}
                  </span>
                </li>
              </ul>
              <p v-else class="mt-2 font-mono text-xs text-muted-foreground">
                Sin servidores MCP configurados.
              </p>
            </div>

            <div class="mt-4 min-w-0">
              <h3 class="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
                Herramientas
              </h3>
              <ul v-if="mcpTools.length > 0" class="mt-2 flex min-w-0 flex-col gap-2">
                <li
                  v-for="tool in mcpTools"
                  :key="tool.name"
                  :data-testid="`mcp-tool-${tool.name}`"
                  class="min-w-0 rounded-[4px] border border-border bg-background px-3 py-2"
                >
                  <div class="flex min-w-0 items-start justify-between gap-3">
                    <div class="min-w-0 flex-1">
                      <div class="flex min-w-0 flex-wrap items-center gap-2">
                        <span class="font-mono text-xs font-medium break-all">
                          {{ tool.name }}
                        </span>
                        <span
                          v-if="tool.readOnlyHint"
                          data-testid="mcp-tool-readonly"
                          class="shrink-0 rounded-[4px] border border-border bg-muted px-1.5 py-0.5 font-mono text-[10px] uppercase tracking-wider text-muted-foreground"
                        >
                          LECTURA
                        </span>
                      </div>
                      <p
                        v-if="tool.description"
                        class="mt-1 text-xs break-words text-muted-foreground"
                      >
                        {{ tool.description }}
                      </p>
                      <p class="mt-1 font-mono text-[10px] break-all text-muted-foreground">
                        {{ tool.serverName }}
                      </p>
                    </div>
                    <button
                      type="button"
                      role="switch"
                      :aria-checked="tool.enabled"
                      :aria-label="`Activar herramienta ${tool.name}`"
                      :disabled="pendingTools[tool.name]"
                      class="relative inline-flex h-5 w-9 shrink-0 items-center rounded-full border transition-colors duration-150 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:opacity-50"
                      :class="tool.enabled ? 'border-primary bg-primary' : 'border-border bg-muted'"
                      @click="toggleTool(tool)"
                    >
                      <span
                        class="inline-block h-3.5 w-3.5 rounded-full bg-card transition-transform duration-150"
                        :class="tool.enabled ? 'translate-x-[18px]' : 'translate-x-[2px]'"
                      />
                    </button>
                  </div>
                  <p
                    v-if="toolErrors[tool.name]"
                    role="alert"
                    data-testid="mcp-tool-error"
                    class="mt-2 rounded-[4px] border border-destructive/30 bg-destructive/10 px-2 py-1 text-xs break-words text-destructive"
                  >
                    {{ toolErrors[tool.name] }}
                  </p>
                </li>
              </ul>
              <p v-else class="mt-2 font-mono text-xs text-muted-foreground">
                Sin herramientas MCP disponibles.
              </p>
            </div>
          </section>

          <!-- Skills dinámicas -->
          <section data-testid="status-skills" class="tech-panel min-w-0 p-4">
            <div class="flex min-w-0 flex-wrap items-center justify-between gap-2">
              <h2 class="label-caps text-muted-foreground">SKILLS</h2>
              <Button
                data-testid="reload-skills-button"
                variant="outline"
                size="sm"
                class="shrink-0 rounded-[4px] shadow-none transition-colors duration-150"
                :disabled="isReloadingSkills"
                :aria-busy="isReloadingSkills"
                @click="reloadSkills"
              >
                <RefreshCw class="h-4 w-4" :class="{ 'animate-spin': isReloadingSkills }" />
                Recargar skills
              </Button>
            </div>

            <p
              v-if="reloadSkillsError"
              data-testid="reload-skills-error"
              role="alert"
              class="mt-2 rounded-[4px] border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs break-words text-destructive"
            >
              {{ reloadSkillsError }}
            </p>
            <p
              v-if="skillsError"
              data-testid="skills-error"
              role="alert"
              class="mt-2 text-xs break-words text-destructive"
            >
              {{ skillsError }}
            </p>

            <ul v-if="skills.length > 0" class="mt-3 flex min-w-0 flex-col gap-2">
              <li
                v-for="skill in skills"
                :key="skill.slug"
                :data-testid="`skill-${skill.slug}`"
                class="min-w-0 rounded-[4px] border border-border bg-background p-3"
              >
                <div class="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                  <span class="font-mono text-xs break-all text-primary">/{{ skill.command }}</span>
                  <span class="min-w-0 text-sm font-medium break-words">{{ skill.name }}</span>
                </div>
                <p v-if="skill.description" class="mt-1 text-xs break-words text-muted-foreground">
                  {{ skill.description }}
                </p>
                <div v-if="(skill.tags?.length ?? 0) > 0" class="mt-2 flex min-w-0 flex-wrap gap-1">
                  <span
                    v-for="tag in skill.tags ?? []"
                    :key="tag"
                    class="rounded-[4px] border border-border bg-muted px-1.5 py-0.5 font-mono text-[10px] tracking-wider text-muted-foreground uppercase"
                  >
                    {{ tag }}
                  </span>
                </div>
              </li>
            </ul>
            <p
              v-else
              data-testid="skills-empty"
              class="mt-3 font-mono text-xs text-muted-foreground"
            >
              Sin skills cargadas en SKILLS_DIR.
            </p>
          </section>
        </div>
      </div>
    </ScrollArea>
  </div>
</template>
