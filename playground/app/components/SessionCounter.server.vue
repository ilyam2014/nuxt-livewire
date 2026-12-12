<script setup lang="ts">
const props = defineProps<{ name: 'first' | 'second' }>()
const count = sessionState('counters.' + props.name, 0, { locked: true })
function increment() {
  count.value++
}
</script>

<template>
  <button @click="increment">{{ name }}: {{ count }}</button>
</template>
