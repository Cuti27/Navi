<script setup lang="ts">
import {
  ArrowLeft,
  CalendarClock,
  Loader2,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  Trash2,
  X,
} from 'lucide-vue-next';
import { Button, buttonVariants } from '@/components/ui/button';
import type {
  CreateScheduleInput,
  ScheduleKind,
  ScheduleRule,
  ScheduledTask,
  Session,
  UpdateScheduleInput,
} from '~/lib/types';

interface ScheduleForm {
  title: string;
  prompt: string;
  scheduleKind: ScheduleKind;
  onceAt: string;
  hour: string;
  minute: string;
  dayOfWeek: string;
  dayOfMonth: string;
  timezone: string;
  targetSessionId: string;
  notifyOnFinish: boolean;
}

const api = useNaviApi();

const tasks = ref<ScheduledTask[]>([]);
const sessions = ref<Session[]>([]);
const isLoading = ref(true);
const isRefreshing = ref(false);
const hasLoaded = ref(false);
const error = ref('');

const actionErrors = ref<Record<string, string>>({});
const pendingAction = ref<Record<string, 'toggle' | 'run' | 'delete' | null>>({});
const confirmDeleteId = ref<string | null>(null);

const isFormOpen = ref(false);
const editingId = ref<string | null>(null);
const formError = ref('');
const isSaving = ref(false);

const inputClass =
  'h-10 w-full min-w-0 rounded-[4px] border border-border bg-background px-3 text-sm text-foreground outline-none transition-colors duration-150 focus-visible:ring-1 focus-visible:ring-ring';

const WEEKDAY_LABELS = ['dom', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb'];
const WEEKDAY_OPTIONS = [
  { value: 0, label: 'Domingo' },
  { value: 1, label: 'Lunes' },
  { value: 2, label: 'Martes' },
  { value: 3, label: 'Miércoles' },
  { value: 4, label: 'Jueves' },
  { value: 5, label: 'Viernes' },
  { value: 6, label: 'Sábado' },
];

const SCHEDULE_KIND_OPTIONS: Array<{ value: ScheduleKind; label: string }> = [
  { value: 'once', label: 'Una vez' },
  { value: 'daily', label: 'Diario' },
  { value: 'weekdays', label: 'Laborables' },
  { value: 'weekly', label: 'Semanal' },
  { value: 'monthly', label: 'Mensual' },
];

function defaultTimezone(): string {
  try {
    const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    return timezone || 'Europe/Madrid';
  } catch {
    return 'Europe/Madrid';
  }
}

function newForm(): ScheduleForm {
  return {
    title: '',
    prompt: '',
    scheduleKind: 'daily',
    onceAt: '',
    hour: '09',
    minute: '00',
    dayOfWeek: '1',
    dayOfMonth: '1',
    timezone: defaultTimezone(),
    targetSessionId: '',
    notifyOnFinish: false,
  };
}

const form = reactive<ScheduleForm>(newForm());

function pad(value: number): string {
  return String(value).padStart(2, '0');
}

function formatClock(hour: number | undefined, minute: number | undefined): string {
  return `${pad(hour ?? 0)}:${pad(minute ?? 0)}`;
}

function describeCadence(task: ScheduledTask): string {
  const rule = task.ruleJson;
  switch (task.scheduleKind) {
    case 'once':
      return 'Una vez';
    case 'daily':
      return `Diario · ${formatClock(rule?.hour, rule?.minute)}`;
    case 'weekdays':
      return `Laborables · ${formatClock(rule?.hour, rule?.minute)}`;
    case 'weekly': {
      const dayIndex = (((rule?.dayOfWeek ?? 0) % 7) + 7) % 7;
      return `Semanal · ${WEEKDAY_LABELS[dayIndex] ?? 'lun'} ${formatClock(rule?.hour, rule?.minute)}`;
    }
    case 'monthly':
      return `Mensual · día ${rule?.dayOfMonth ?? 1} ${formatClock(rule?.hour, rule?.minute)}`;
    default:
      return task.scheduleKind;
  }
}

function statusLabel(task: ScheduledTask): string | null {
  switch (task.lastRunStatus) {
    case 'success':
      return 'OK';
    case 'error':
      return 'ERROR';
    case 'skipped':
      return 'OMITIDA';
    default:
      return null;
  }
}

function statusClass(task: ScheduledTask): string {
  switch (task.lastRunStatus) {
    case 'success':
      return 'border-primary/40 bg-primary/10 text-primary';
    case 'error':
      return 'border-destructive/40 bg-destructive/10 text-destructive';
    default:
      return 'border-border bg-muted text-muted-foreground';
  }
}

function formatDate(value: string | null | undefined): string {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString('es-ES', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function toDateTimeLocal(value: string | null | undefined): string {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  const local = new Date(date.getTime() - date.getTimezoneOffset() * 60000);
  return local.toISOString().slice(0, 16);
}

function getErrorStatus(err: unknown): number | undefined {
  if (!err || typeof err !== 'object') return undefined;
  const candidate = err as {
    statusCode?: number;
    status?: number;
    response?: { status?: number };
  };
  return candidate.statusCode ?? candidate.status ?? candidate.response?.status;
}

function getErrorMessage(err: unknown): string {
  if (!err || typeof err !== 'object') return '';
  const candidate = err as {
    data?: unknown;
    response?: { _data?: unknown };
  };
  const payload = candidate.data ?? candidate.response?._data;
  if (typeof payload === 'string' && payload.trim()) return payload.trim();
  if (payload && typeof payload === 'object' && 'error' in payload) {
    const message = (payload as { error?: unknown }).error;
    if (typeof message === 'string' && message.trim()) return message.trim();
  }
  return '';
}

function clearActionError(id: string) {
  if (!(id in actionErrors.value)) return;
  const next = { ...actionErrors.value };
  delete next[id];
  actionErrors.value = next;
}

async function loadSessionsBestEffort(): Promise<Session[]> {
  try {
    const result = await api.getSessions?.();
    return Array.isArray(result) ? result : [];
  } catch {
    return [];
  }
}

async function loadSchedules() {
  const firstLoad = !hasLoaded.value;
  if (firstLoad) {
    isLoading.value = true;
  } else {
    isRefreshing.value = true;
  }
  error.value = '';
  try {
    const [taskList, sessionList] = await Promise.all([
      api.getSchedules?.(),
      loadSessionsBestEffort(),
    ]);
    tasks.value = Array.isArray(taskList) ? [...taskList] : [];
    sessions.value = sessionList;
    hasLoaded.value = true;
  } catch (err) {
    console.error(err);
    error.value = 'No se pudieron cargar las tareas programadas. Inténtalo de nuevo.';
  } finally {
    isLoading.value = false;
    isRefreshing.value = false;
  }
}

function replaceTask(updated: ScheduledTask) {
  const index = tasks.value.findIndex((task) => task.id === updated.id);
  if (index >= 0) {
    tasks.value[index] = updated;
  } else {
    tasks.value.push(updated);
  }
}

async function toggleTask(task: ScheduledTask) {
  if (pendingAction.value[task.id]) return;
  clearActionError(task.id);
  pendingAction.value = { ...pendingAction.value, [task.id]: 'toggle' };
  try {
    if (!api.updateSchedule) throw new Error('updateSchedule no está disponible');
    const updated = await api.updateSchedule(task.id, { enabled: !task.enabled });
    replaceTask(updated ?? { ...task, enabled: !task.enabled });
  } catch (err) {
    console.error(err);
    actionErrors.value = {
      ...actionErrors.value,
      [task.id]: getErrorMessage(err) || 'No se pudo actualizar la tarea.',
    };
  } finally {
    pendingAction.value = { ...pendingAction.value, [task.id]: null };
  }
}

async function runNow(task: ScheduledTask) {
  if (pendingAction.value[task.id]) return;
  clearActionError(task.id);
  pendingAction.value = { ...pendingAction.value, [task.id]: 'run' };
  try {
    if (!api.runScheduleNow) throw new Error('runScheduleNow no está disponible');
    const updated = await api.runScheduleNow(task.id);
    if (updated) replaceTask(updated);
  } catch (err) {
    console.error(err);
    const message =
      getErrorStatus(err) === 409
        ? 'La tarea ya se está ejecutando.'
        : getErrorMessage(err) || 'No se pudo ejecutar la tarea ahora.';
    actionErrors.value = { ...actionErrors.value, [task.id]: message };
  } finally {
    pendingAction.value = { ...pendingAction.value, [task.id]: null };
  }
}

function askDelete(id: string) {
  confirmDeleteId.value = id;
  clearActionError(id);
}

function cancelDelete() {
  confirmDeleteId.value = null;
}

async function confirmDelete(task: ScheduledTask) {
  if (pendingAction.value[task.id]) return;
  confirmDeleteId.value = null;
  clearActionError(task.id);
  pendingAction.value = { ...pendingAction.value, [task.id]: 'delete' };
  try {
    if (!api.deleteSchedule) throw new Error('deleteSchedule no está disponible');
    await api.deleteSchedule(task.id);
    tasks.value = tasks.value.filter((item) => item.id !== task.id);
    if (editingId.value === task.id) {
      closeForm();
    }
  } catch (err) {
    console.error(err);
    actionErrors.value = {
      ...actionErrors.value,
      [task.id]: getErrorMessage(err) || 'No se pudo borrar la tarea. Inténtalo de nuevo.',
    };
  } finally {
    pendingAction.value = { ...pendingAction.value, [task.id]: null };
  }
}

function openCreateForm() {
  Object.assign(form, newForm());
  editingId.value = null;
  formError.value = '';
  confirmDeleteId.value = null;
  isFormOpen.value = true;
}

function openEditForm(task: ScheduledTask) {
  Object.assign(form, {
    title: task.title,
    prompt: task.prompt,
    scheduleKind: task.scheduleKind,
    onceAt: task.scheduleKind === 'once' ? toDateTimeLocal(task.nextRunAt) : '',
    hour: pad(task.ruleJson?.hour ?? 9),
    minute: pad(task.ruleJson?.minute ?? 0),
    dayOfWeek: String(task.ruleJson?.dayOfWeek ?? 1),
    dayOfMonth: String(task.ruleJson?.dayOfMonth ?? 1),
    timezone: task.timezone || defaultTimezone(),
    targetSessionId: task.targetSessionId ?? '',
    notifyOnFinish: task.notifyOnFinish,
  } satisfies ScheduleForm);
  editingId.value = task.id;
  formError.value = '';
  confirmDeleteId.value = null;
  isFormOpen.value = true;
}

function closeForm() {
  isFormOpen.value = false;
  editingId.value = null;
  formError.value = '';
}

function parseInteger(value: string, fallback: number): number {
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function buildScheduleInput(): { input?: CreateScheduleInput; error?: string } {
  const title = form.title.trim();
  const prompt = form.prompt.trim();
  const timezone = form.timezone.trim();
  if (!title) return { error: 'El título es obligatorio.' };
  if (!prompt) return { error: 'El prompt es obligatorio.' };
  if (!timezone) return { error: 'La zona horaria es obligatoria.' };

  const base = {
    title,
    prompt,
    scheduleKind: form.scheduleKind,
    timezone,
    targetSessionId: form.targetSessionId || null,
    notifyOnFinish: form.notifyOnFinish,
  };

  if (form.scheduleKind === 'once') {
    if (!form.onceAt) return { error: 'Indica la fecha y hora de ejecución.' };
    const date = new Date(form.onceAt);
    if (Number.isNaN(date.getTime())) return { error: 'La fecha de ejecución no es válida.' };
    return {
      input: {
        ...base,
        rule: null,
        onceAt: date.toISOString(),
      },
    };
  }

  const hour = parseInteger(form.hour, -1);
  const minute = parseInteger(form.minute, -1);
  if (hour < 0 || hour > 23) return { error: 'La hora debe estar entre 0 y 23.' };
  if (minute < 0 || minute > 59) return { error: 'Los minutos deben estar entre 0 y 59.' };

  const rule: ScheduleRule = { hour, minute };
  if (form.scheduleKind === 'weekly') {
    const day = parseInteger(form.dayOfWeek, -1);
    if (day < 0 || day > 6) return { error: 'Selecciona un día de la semana válido.' };
    rule.dayOfWeek = day;
  }
  if (form.scheduleKind === 'monthly') {
    const day = parseInteger(form.dayOfMonth, -1);
    if (day < 1 || day > 31) return { error: 'El día del mes debe estar entre 1 y 31.' };
    rule.dayOfMonth = day;
  }

  return { input: { ...base, rule } };
}

async function saveSchedule() {
  formError.value = '';
  const built = buildScheduleInput();
  if (!built.input) {
    formError.value = built.error ?? 'Revisa los campos del formulario.';
    return;
  }

  isSaving.value = true;
  try {
    if (editingId.value) {
      if (!api.updateSchedule) throw new Error('updateSchedule no está disponible');
      const payload: UpdateScheduleInput = built.input;
      const updated = await api.updateSchedule(editingId.value, payload);
      if (updated) replaceTask(updated);
      else await loadSchedules();
    } else {
      if (!api.createSchedule) throw new Error('createSchedule no está disponible');
      const created = await api.createSchedule(built.input);
      if (created) tasks.value = [...tasks.value, created];
      else await loadSchedules();
    }
    closeForm();
  } catch (err) {
    console.error(err);
    const status = getErrorStatus(err);
    const extracted = getErrorMessage(err);
    if (extracted) {
      formError.value = extracted;
    } else if (status === 409) {
      formError.value = 'Ya existe una tarea programada en conflicto.';
    } else if (status === 400) {
      formError.value = 'La configuración de la tarea no es válida.';
    } else {
      formError.value = 'No se pudo guardar la tarea. Inténtalo de nuevo.';
    }
  } finally {
    isSaving.value = false;
  }
}

onMounted(() => {
  void loadSchedules();
});
</script>

<template>
  <div class="blueprint-grid min-h-dvh w-full min-w-0 overflow-x-hidden">
    <div
      class="mx-auto flex w-full max-w-4xl min-w-0 flex-col gap-4 px-4 py-5 pb-safe sm:px-6 sm:py-8"
    >
      <header class="flex min-w-0 flex-col gap-3">
        <div class="flex min-w-0 flex-wrap items-center justify-between gap-2">
          <span class="label-caps text-muted-foreground">AUTOMATION // SCHEDULES</span>
          <NuxtLink
            to="/"
            data-testid="schedules-back"
            aria-label="Volver"
            :class="buttonVariants({ variant: 'outline', size: 'sm' })"
            class="h-9 px-2.5"
          >
            <ArrowLeft class="h-4 w-4" />
            <span class="hidden sm:inline">Volver</span>
          </NuxtLink>
        </div>

        <div class="flex min-w-0 flex-wrap items-center justify-between gap-2">
          <div class="flex min-w-0 items-center gap-2">
            <CalendarClock class="h-5 w-5 shrink-0 text-primary" />
            <h1 class="headline-lg-mobile sm:headline-lg">Programadas</h1>
          </div>
          <div class="flex shrink-0 flex-wrap items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              data-testid="schedules-refresh"
              :disabled="isLoading || isRefreshing"
              class="h-9 px-2.5"
              @click="loadSchedules"
            >
              <RefreshCw class="h-4 w-4" :class="{ 'animate-spin': isRefreshing }" />
              <span class="hidden sm:inline">Refrescar</span>
            </Button>
            <Button size="sm" data-testid="new-schedule-button" class="h-9" @click="openCreateForm">
              <Plus class="h-4 w-4" />
              Nueva tarea
            </Button>
          </div>
        </div>
      </header>

      <section
        v-if="isFormOpen"
        data-testid="schedule-form"
        class="tech-panel flex min-w-0 flex-col gap-3 p-4"
      >
        <div class="flex min-w-0 items-center justify-between gap-2">
          <h2 class="label-caps text-muted-foreground">
            {{ editingId ? 'Editar tarea' : 'Nueva tarea' }}
          </h2>
          <button
            type="button"
            aria-label="Cerrar formulario"
            class="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-[4px] text-muted-foreground transition-colors duration-150 hover:bg-accent hover:text-foreground"
            @click="closeForm"
          >
            <X class="h-4 w-4" />
          </button>
        </div>

        <form class="flex min-w-0 flex-col gap-3" @submit.prevent="saveSchedule">
          <div class="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2">
            <div class="flex min-w-0 flex-col gap-1 sm:col-span-2">
              <label for="schedule-title" class="label-caps text-muted-foreground">Título</label>
              <input
                id="schedule-title"
                v-model="form.title"
                data-testid="schedule-title-input"
                type="text"
                required
                :class="inputClass"
              />
            </div>

            <div class="flex min-w-0 flex-col gap-1 sm:col-span-2">
              <label for="schedule-prompt" class="label-caps text-muted-foreground">Prompt</label>
              <textarea
                id="schedule-prompt"
                v-model="form.prompt"
                data-testid="schedule-prompt-input"
                rows="3"
                required
                :class="[inputClass, 'min-h-[88px] py-2']"
              />
            </div>

            <div class="flex min-w-0 flex-col gap-1">
              <label for="schedule-kind" class="label-caps text-muted-foreground">Cadencia</label>
              <select
                id="schedule-kind"
                v-model="form.scheduleKind"
                data-testid="schedule-kind-select"
                :class="inputClass"
              >
                <option
                  v-for="option in SCHEDULE_KIND_OPTIONS"
                  :key="option.value"
                  :value="option.value"
                >
                  {{ option.label }}
                </option>
              </select>
            </div>

            <div class="flex min-w-0 flex-col gap-1">
              <label for="schedule-timezone" class="label-caps text-muted-foreground"
                >Zona horaria</label
              >
              <input
                id="schedule-timezone"
                v-model="form.timezone"
                data-testid="schedule-timezone-input"
                type="text"
                :class="inputClass"
              />
            </div>

            <div
              v-if="form.scheduleKind === 'once'"
              class="flex min-w-0 flex-col gap-1 sm:col-span-2"
            >
              <label for="schedule-once-at" class="label-caps text-muted-foreground"
                >Fecha y hora</label
              >
              <input
                id="schedule-once-at"
                v-model="form.onceAt"
                data-testid="schedule-once-at-input"
                type="datetime-local"
                :class="inputClass"
              />
            </div>

            <template v-else>
              <div class="flex min-w-0 flex-col gap-1">
                <label for="schedule-hour" class="label-caps text-muted-foreground">Hora</label>
                <input
                  id="schedule-hour"
                  v-model="form.hour"
                  data-testid="schedule-hour-input"
                  type="number"
                  min="0"
                  max="23"
                  :class="inputClass"
                />
              </div>

              <div class="flex min-w-0 flex-col gap-1">
                <label for="schedule-minute" class="label-caps text-muted-foreground">Minuto</label>
                <input
                  id="schedule-minute"
                  v-model="form.minute"
                  data-testid="schedule-minute-input"
                  type="number"
                  min="0"
                  max="59"
                  :class="inputClass"
                />
              </div>

              <div
                v-if="form.scheduleKind === 'weekly'"
                class="flex min-w-0 flex-col gap-1 sm:col-span-2"
              >
                <label for="schedule-day-of-week" class="label-caps text-muted-foreground"
                  >Día de la semana</label
                >
                <select
                  id="schedule-day-of-week"
                  v-model="form.dayOfWeek"
                  data-testid="schedule-day-of-week-select"
                  :class="inputClass"
                >
                  <option
                    v-for="option in WEEKDAY_OPTIONS"
                    :key="option.value"
                    :value="String(option.value)"
                  >
                    {{ option.label }}
                  </option>
                </select>
              </div>

              <div
                v-if="form.scheduleKind === 'monthly'"
                class="flex min-w-0 flex-col gap-1 sm:col-span-2"
              >
                <label for="schedule-day-of-month" class="label-caps text-muted-foreground"
                  >Día del mes</label
                >
                <input
                  id="schedule-day-of-month"
                  v-model="form.dayOfMonth"
                  data-testid="schedule-day-of-month-input"
                  type="number"
                  min="1"
                  max="31"
                  :class="inputClass"
                />
              </div>
            </template>

            <div class="flex min-w-0 flex-col gap-1 sm:col-span-2">
              <label for="schedule-target-session" class="label-caps text-muted-foreground"
                >Sesión destino</label
              >
              <select
                id="schedule-target-session"
                v-model="form.targetSessionId"
                data-testid="schedule-target-session-select"
                :class="inputClass"
              >
                <option value="">Nueva sesión</option>
                <option v-for="session in sessions" :key="session.id" :value="session.id">
                  {{ session.title || 'Sesión sin título' }}
                </option>
              </select>
            </div>

            <label
              for="schedule-notify"
              class="flex min-w-0 items-center gap-2 text-sm text-foreground sm:col-span-2"
            >
              <input
                id="schedule-notify"
                v-model="form.notifyOnFinish"
                data-testid="schedule-notify-checkbox"
                type="checkbox"
                class="h-4 w-4 shrink-0 accent-primary"
              />
              <span>Avisar al terminar</span>
            </label>
          </div>

          <p
            v-if="formError"
            data-testid="schedule-form-error"
            class="break-words rounded-[4px] border border-destructive/40 bg-destructive/5 px-3 py-2 text-xs text-destructive"
          >
            {{ formError }}
          </p>

          <div class="flex flex-wrap items-center gap-2">
            <Button type="submit" size="sm" data-testid="schedule-save-button" :disabled="isSaving">
              <Loader2 v-if="isSaving" class="h-4 w-4 animate-spin" />
              {{ editingId ? 'Guardar cambios' : 'Crear tarea' }}
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              data-testid="schedule-cancel-button"
              :disabled="isSaving"
              @click="closeForm"
            >
              Cancelar
            </Button>
          </div>
        </form>
      </section>

      <div
        v-if="isLoading"
        data-testid="schedules-loading"
        class="tech-panel flex items-center justify-center gap-2 px-4 py-10 text-sm text-muted-foreground"
      >
        <Loader2 class="h-4 w-4 animate-spin" />
        <span>Cargando tareas programadas...</span>
      </div>

      <div
        v-else-if="error && !hasLoaded"
        data-testid="schedules-error"
        class="tech-panel flex flex-col items-start gap-3 border-destructive/40 p-4"
      >
        <p class="text-sm text-destructive">{{ error }}</p>
        <Button size="sm" data-testid="schedules-retry" @click="loadSchedules">Reintentar</Button>
      </div>

      <template v-else>
        <div
          v-if="error"
          data-testid="schedules-inline-error"
          class="rounded-[4px] border border-destructive/40 bg-destructive/5 px-3 py-2 text-xs text-destructive"
        >
          {{ error }}
        </div>

        <section
          v-if="tasks.length === 0"
          data-testid="schedules-empty"
          class="tech-panel flex flex-col items-center gap-2 px-4 py-10 text-center"
        >
          <CalendarClock class="h-6 w-6 text-primary" />
          <p class="text-sm font-medium text-foreground">No hay tareas programadas</p>
          <p class="text-xs text-muted-foreground">
            Crea una tarea para que Navi se ejecute automáticamente según un calendario.
          </p>
        </section>

        <div v-else class="flex min-w-0 flex-col gap-3">
          <article
            v-for="task in tasks"
            :key="task.id"
            :data-testid="`schedule-card-${task.id}`"
            class="tech-panel flex min-w-0 flex-col gap-3 p-4"
          >
            <div class="flex min-w-0 flex-wrap items-start justify-between gap-2">
              <div class="min-w-0 flex-1">
                <div class="flex min-w-0 flex-wrap items-center gap-2">
                  <h2 class="min-w-0 break-words text-base font-medium text-foreground">
                    {{ task.title }}
                  </h2>
                  <span
                    v-if="statusLabel(task)"
                    :data-testid="`schedule-status-${task.id}`"
                    class="label-caps shrink-0 rounded-[4px] border px-1.5 py-0.5 text-[9px]"
                    :class="statusClass(task)"
                  >
                    {{ statusLabel(task) }}
                  </span>
                </div>
                <p class="mt-1 break-words font-mono text-xs text-foreground">
                  {{ describeCadence(task) }}
                </p>
                <p class="break-all font-mono text-[11px] text-muted-foreground">
                  {{ task.timezone }}
                </p>
              </div>

              <button
                type="button"
                role="switch"
                :aria-checked="task.enabled"
                :aria-label="task.enabled ? `Pausar ${task.title}` : `Activar ${task.title}`"
                :data-testid="`schedule-toggle-${task.id}`"
                class="relative inline-flex h-6 w-11 shrink-0 items-center rounded-full border transition-colors duration-150"
                :class="task.enabled ? 'border-primary bg-primary' : 'border-border bg-muted'"
                @click="toggleTask(task)"
              >
                <span
                  class="inline-block h-4 w-4 rounded-full bg-background transition-transform duration-150"
                  :class="task.enabled ? 'translate-x-[22px]' : 'translate-x-0.5'"
                />
              </button>
            </div>

            <dl class="grid min-w-0 grid-cols-1 gap-2 text-xs sm:grid-cols-2">
              <div class="flex min-w-0 flex-col gap-0.5">
                <dt class="label-caps text-muted-foreground">Próxima</dt>
                <dd class="break-words font-mono tabular-nums text-foreground">
                  {{ formatDate(task.nextRunAt) }}
                </dd>
              </div>
              <div class="flex min-w-0 flex-col gap-0.5">
                <dt class="label-caps text-muted-foreground">Última</dt>
                <dd class="break-words font-mono tabular-nums text-foreground">
                  {{ formatDate(task.lastRunAt) }}
                </dd>
              </div>
              <div class="flex min-w-0 flex-col gap-0.5">
                <dt class="label-caps text-muted-foreground">Ejecuciones</dt>
                <dd
                  :data-testid="`schedule-runcount-${task.id}`"
                  class="font-mono tabular-nums text-foreground"
                >
                  {{ task.runCount }}
                </dd>
              </div>
              <div v-if="task.lastRunSessionId" class="flex min-w-0 flex-col gap-0.5">
                <dt class="label-caps text-muted-foreground">Última sesión</dt>
                <dd class="min-w-0">
                  <NuxtLink
                    :to="`/chat/${task.lastRunSessionId}`"
                    :data-testid="`schedule-last-session-${task.id}`"
                    class="break-all font-mono text-xs text-primary underline underline-offset-2"
                  >
                    Abrir conversación
                  </NuxtLink>
                </dd>
              </div>
            </dl>

            <p
              v-if="task.lastRunError"
              class="break-words rounded-[4px] border border-destructive/30 bg-destructive/5 px-2.5 py-1.5 text-xs text-destructive"
            >
              {{ task.lastRunError }}
            </p>

            <p
              v-if="actionErrors[task.id]"
              :data-testid="`schedule-error-${task.id}`"
              class="break-words text-xs text-destructive"
            >
              {{ actionErrors[task.id] }}
            </p>

            <div class="flex flex-wrap items-center gap-2">
              <Button
                variant="outline"
                size="sm"
                :data-testid="`schedule-run-now-${task.id}`"
                :disabled="Boolean(pendingAction[task.id])"
                @click="runNow(task)"
              >
                <Loader2 v-if="pendingAction[task.id] === 'run'" class="h-4 w-4 animate-spin" />
                <Play v-else class="h-4 w-4" />
                Ejecutar ahora
              </Button>
              <Button
                variant="outline"
                size="sm"
                :data-testid="`schedule-edit-${task.id}`"
                :disabled="Boolean(pendingAction[task.id])"
                @click="openEditForm(task)"
              >
                <Pencil class="h-4 w-4" />
                Editar
              </Button>
              <Button
                variant="outline"
                size="sm"
                :data-testid="`schedule-delete-${task.id}`"
                :disabled="Boolean(pendingAction[task.id])"
                @click="askDelete(task.id)"
              >
                <Loader2 v-if="pendingAction[task.id] === 'delete'" class="h-4 w-4 animate-spin" />
                <Trash2 v-else class="h-4 w-4" />
                Borrar
              </Button>
            </div>

            <div
              v-if="confirmDeleteId === task.id"
              :data-testid="`confirm-delete-${task.id}`"
              class="flex min-w-0 flex-wrap items-center justify-between gap-2 rounded-[4px] border border-destructive/40 bg-destructive/5 p-2.5"
            >
              <p class="min-w-0 break-words text-xs text-foreground">
                ¿Borrar esta tarea programada?
              </p>
              <div class="flex shrink-0 flex-wrap items-center gap-2">
                <Button
                  variant="destructive"
                  size="sm"
                  :data-testid="`confirm-delete-button-${task.id}`"
                  :disabled="Boolean(pendingAction[task.id])"
                  @click="confirmDelete(task)"
                >
                  Confirmar
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  :data-testid="`cancel-delete-button-${task.id}`"
                  :disabled="Boolean(pendingAction[task.id])"
                  @click="cancelDelete"
                >
                  Cancelar
                </Button>
              </div>
            </div>
          </article>
        </div>
      </template>
    </div>
  </div>
</template>
