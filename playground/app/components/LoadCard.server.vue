<script setup lang="ts">
defineProps<{ label: string }>()
const count = state(0)

function increment() {
  count.value++
}
</script>

<template>
  <article class="load-card">
    <h3>{{ label }}</h3>
    <button @click="increment">Count: {{ count }}</button>
  </article>
</template>
