<script setup lang="ts">
const props = defineProps<{
  loaded: number
  onLoadMore: () => void | Promise<void>
}>()

const target = ref<HTMLElement>()
const loading = ref(false)
let observer: IntersectionObserver | undefined

async function requestMore() {
  if (loading.value) return

  const before = props.loaded
  loading.value = true
  try {
    await props.onLoadMore()
    await nextTick()
    if (props.loaded > before && target.value && observer) {
      observer.unobserve(target.value)
      observer.observe(target.value)
    }
  } finally {
    loading.value = false
  }
}

onMounted(() => {
  if (!target.value || typeof IntersectionObserver === 'undefined') return

  observer = new IntersectionObserver((entries) => {
    if (entries.some(entry => entry.isIntersecting)) void requestMore()
  })
  observer.observe(target.value)
})

onBeforeUnmount(() => observer?.disconnect())
</script>

<template>
  <div ref="target" class="gallery-sentinel">
    <button type="button" aria-controls="gallery-grid" :disabled="loading" @click="requestMore">
      {{ loading ? 'Loading…' : 'Load more photos' }}
    </button>
    <p class="sr-only" role="status">{{ loaded }} photos shown</p>
  </div>
</template>

<style scoped>
.gallery-sentinel {
  display: grid;
  justify-items: center;
  min-block-size: 4rem;
  margin-block-start: 2rem;
}

button {
  align-self: start;
  min-inline-size: 10rem;
  border: 1px solid #aebfb4;
  border-radius: .5rem;
  padding: .625rem 1.125rem;
  color: #224e3e;
  background: #fcfdf9;
  font: inherit;
  font-weight: 600;
  cursor: pointer;
}

button:hover {
  background: #e5eee6;
}

button:disabled {
  cursor: wait;
}

.sr-only {
  position: absolute;
  inline-size: 1px;
  block-size: 1px;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: nowrap;
}
</style>
