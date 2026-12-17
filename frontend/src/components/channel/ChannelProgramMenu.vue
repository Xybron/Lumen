<script setup lang="ts">
import { computed } from 'vue';
import { Check, Clapperboard, Link2 } from 'lucide-vue-next';
import { DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuSeparator,
  DropdownMenuSub, DropdownMenuSubContent, DropdownMenuSubTrigger } from '@/components/ui/dropdown-menu';
import { useStudioStore } from '@/stores/studio';
import type { ChannelProgram } from '@/composables/useChannelProgram';

const props = defineProps<{ program: ChannelProgram }>();
const studio = useStudioStore();
const name = computed(() => props.program.channel?.name ?? 'This channel');
const programId = computed(() => studio.state?.program?.id);
const others = computed(() => props.program.scenes.filter(scene => scene.id !== props.program.target?.scene.id));
const linkedId = computed(() => props.program.target?.linked ? props.program.target.scene.id : 'auto');
const caption = computed(() => {
  const target = props.program.target;
  if (target?.linked) return 'Send to Program always shows this scene';
  if (target) return `Picked automatically: ${name.value} is largest here`;
  return `No scene shows ${name.value} yet. The first send makes this one${props.program.templateName ? ` from the ${props.program.templateName} template` : ''}.`;
});
function choose(value: unknown) {
  if (typeof value === 'string' && value !== linkedId.value) void props.program.link(value === 'auto' ? null : value);
}
</script>

<template>
  <DropdownMenuContent class="send-program-menu" align="end" :side-offset="6" :aria-label="`Scenes for ${name}’s Send to Program`">
    <DropdownMenuLabel class="send-program-menu-heading">{{ program.target?.linked ? 'Linked scene' : 'Sends' }}</DropdownMenuLabel>
    <DropdownMenuItem class="send-program-menu-scene" :disabled="program.live || program.busy" @select="program.send()">
      <Check :size="14" class="send-program-menu-check" />
      <span><b>{{ program.sends }}</b><small>{{ caption }}</small></span>
    </DropdownMenuItem>
    <template v-if="others.length">
      <DropdownMenuLabel class="send-program-menu-heading">Send another scene once</DropdownMenuLabel>
      <DropdownMenuItem v-for="scene in others" :key="scene.id" class="send-program-menu-scene is-indented" :disabled="program.busy || programId === scene.id" @select="program.send(scene.id)">
        <span><b>{{ scene.name }}</b><small v-if="programId === scene.id">On Program now</small></span>
      </DropdownMenuItem>
    </template>
    <DropdownMenuSeparator />
    <DropdownMenuSub>
      <DropdownMenuSubTrigger class="send-program-menu-action" :disabled="!program.scenes.length"><Link2 :size="14" />Change linked scene</DropdownMenuSubTrigger>
      <DropdownMenuSubContent class="send-program-menu">
        <DropdownMenuRadioGroup :model-value="linkedId" @update:model-value="choose">
          <DropdownMenuRadioItem value="auto" class="send-program-menu-radio">Pick automatically</DropdownMenuRadioItem>
          <DropdownMenuRadioItem v-for="scene in program.scenes" :key="scene.id" :value="scene.id" class="send-program-menu-radio">{{ scene.name }}</DropdownMenuRadioItem>
        </DropdownMenuRadioGroup>
        <p class="send-program-menu-note">Only scenes that show {{ name }} are listed.</p>
      </DropdownMenuSubContent>
    </DropdownMenuSub>
    <DropdownMenuItem class="send-program-menu-action" @select="program.openInStudio()"><Clapperboard :size="14" />Open in Studio</DropdownMenuItem>
  </DropdownMenuContent>
</template>
