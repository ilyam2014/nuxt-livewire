<script lang="ts">
let nextInstance = 0
</script>

<script setup lang="ts">
import { onBeforeUnmount, onBeforeUpdate, onMounted, ref, useAttrs } from 'vue'
import { NuxtIsland } from '#components'

defineOptions({ inheritAttrs: false })
type IslandName = InstanceType<typeof NuxtIsland>['$props']['name']
const props = defineProps<{ livewireName: IslandName, livewireMode: 'lazy' | 'defer' }>()
const attrs = useAttrs()
const host = ref<HTMLElement>()
const ready = ref(false)
const requestKey = ref('')
let frame = 0
let observer: IntersectionObserver | undefined
let previousInput: string

// Nuxt caches island HTML by name, context and props. Returning to an earlier
// set of props must not revive its original HTML with an already edited snapshot.
function renew() {
  requestKey.value = String(++nextInstance)
}

onBeforeUpdate(() => {
  const input = JSON.stringify([props.livewireName, attrs])
  if (input === previousInput) return
  previousInput = input
  renew()
})

function load() {
  if (ready.value || !host.value?.isConnected) return
  observer?.disconnect()
  ready.value = true
}

onMounted(() => {
  if (props.livewireMode === 'lazy' && typeof IntersectionObserver !== 'undefined') {
    observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) load()
    })
    observer.observe(host.value!)
  } else {
    // Let the browser paint the placeholder even on a client-side navigation.
    frame = requestAnimationFrame(() => { frame = requestAnimationFrame(load) })
  }
})

onBeforeUnmount(() => {
  observer?.disconnect()
  cancelAnimationFrame(frame)
})
</script>

<template>
  <div ref="host" :data-livewire-load="livewireMode" :style="ready ? 'display: contents' : 'min-height: 1px'">
    <Suspense v-if="ready" :key="requestKey">
      <NuxtIsland
        :name="livewireName"
        :context="{ livewire: requestKey }"
        :props="{ ...attrs }"
      >
        <template #fallback="{ error }">
          <button v-if="error" type="button" @click="renew">Retry</button>
          <slot v-else name="fallback" />
        </template>
      </NuxtIsland>
      <template #fallback><div aria-busy="true"><slot name="fallback" /></div></template>
    </Suspense>
    <div v-else aria-busy="true"><slot name="fallback" /></div>
  </div>
</template>
