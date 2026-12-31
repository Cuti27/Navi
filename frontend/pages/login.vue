<template>
  <div class="w-full max-w-sm">
    <Card class="tech-panel rounded-[4px] border-border shadow-none">
      <div class="flex items-center justify-between gap-2 border-b border-border/60 px-6 py-3">
        <div class="flex items-center gap-2">
          <span class="h-2 w-2 rounded-full bg-primary" aria-hidden="true" />
          <span class="label-caps text-muted-foreground">ACCESS // AUTHENTICATION</span>
        </div>
        <span class="label-caps tabular-nums text-muted-foreground/70">V2</span>
      </div>
      <CardHeader class="space-y-1">
        <CardTitle class="headline-md tracking-tight"> Vincular con Navi </CardTitle>
        <CardDescription class="font-mono text-xs uppercase tracking-widest text-muted-foreground">
          Token Maestro requerido
        </CardDescription>
      </CardHeader>
      <form @submit.prevent="handleSubmit">
        <CardContent class="space-y-4">
          <div class="space-y-2">
            <Label for="token" class="label-caps text-muted-foreground"> Token </Label>
            <div class="relative">
              <Input
                id="token"
                v-model="tokenInput"
                :type="showPassword ? 'text' : 'password'"
                placeholder="••••••••"
                :disabled="isLoading"
                class="rounded-[4px] font-mono transition-colors duration-150"
              />
              <Button
                type="button"
                variant="ghost"
                size="icon"
                class="absolute right-0 top-0 h-full rounded-[4px] px-3 py-2 text-muted-foreground transition-colors duration-150 hover:bg-transparent"
                @click="showPassword = !showPassword"
                :disabled="isLoading"
                tabindex="-1"
              >
                <Eye v-if="showPassword" class="h-4 w-4" />
                <EyeOff v-else class="h-4 w-4" />
              </Button>
            </div>
          </div>
          <p v-if="error" class="text-sm text-destructive">{{ error }}</p>
        </CardContent>
        <CardFooter>
          <Button
            type="submit"
            class="w-full rounded-[4px] transition-colors duration-150"
            :disabled="isLoading || !tokenInput"
          >
            <Loader2 v-if="isLoading" class="mr-2 h-4 w-4 animate-spin" />
            Entrar
          </Button>
        </CardFooter>
      </form>
      <div class="flex items-center justify-between gap-2 border-t border-border/60 px-6 py-3">
        <span class="label-caps text-muted-foreground">NAVI // SECURE LINK</span>
        <span
          class="label-caps inline-flex items-center gap-1.5 tabular-nums text-muted-foreground"
        >
          <span class="h-1.5 w-1.5 rounded-full bg-secondary" aria-hidden="true" />
          TLS
        </span>
      </div>
    </Card>
  </div>
</template>

<script setup lang="ts">
import { Eye, EyeOff, Loader2 } from 'lucide-vue-next';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

definePageMeta({ layout: 'auth' });

const tokenInput = ref('');
const showPassword = ref(false);
const isLoading = ref(false);
const error = ref('');

const auth = useAuthStore();
const api = useNaviApi();
const router = useRouter();

async function handleSubmit() {
  error.value = '';
  isLoading.value = true;

  try {
    // Store token temporarily to validate
    auth.setToken(tokenInput.value.trim());
    await api.getSessions();
    await router.push('/');
  } catch (err) {
    auth.clearToken();
    error.value = 'Token inválido o backend no disponible';
    console.error(err);
  } finally {
    isLoading.value = false;
  }
}
</script>
