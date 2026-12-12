<script lang="ts">
let nextInstance = 0
</script>

<script setup lang="ts">
import { onBeforeUnmount, onBeforeUpdate, onMounted, onServerPrefetch, ref, useAttrs } from 'vue'
import { useRequestEvent } from 'nuxt/app'
import sessionIslands from '#server-session-islands'
import { NuxtIsland } from '#components'
import { getLivewireContext } from './server/request-context.js'
import { stableIslandProps } from './model-props.js'

defineOptions({ inheritAttrs: false })
type IslandName = InstanceType<typeof NuxtIsland>['$props']['name']
const props = defineProps<{ livewireName: IslandName, livewireMode: 'lazy' | 'defer' }>()
// Establish one cookie on the HTML response before parallel lazy requests start.
if (import.meta.server && sessionIslands.has(props.livewireName)) {
  const event = useRequestEvent()
  if (event) onServerPrefetch(() => getLivewireContext(event.context).resolveSession())
}
const attrs = useAttrs()
const host = ref<HTMLElement>()
const ready = ref(false)
const requestKey = ref('')
let frame = 0
let observer: IntersectionObserver | undefined
let previousInput: string
let islandProps: Record<string, unknown>

// Nuxt caches island HTML by name, context and props. Returning to an earlier
// set of props must not revive its original HTML with an already edited snapshot.
function renew() {
  requestKey.value = String(++nextInstance)
}

onBeforeUpdate(() => {
  // Model values belong to the connected drafts after the first mount.
  const input = JSON.stringify([props.livewireName, stableIslandProps(attrs)])
  if (input === previousInput) return
  previousInput = input
  islandProps = { ...attrs }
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
        :props="islandProps"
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
