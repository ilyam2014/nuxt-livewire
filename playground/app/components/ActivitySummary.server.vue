<script setup lang="ts">
const received = state(0)
const last = state('')

on('message-published', (message) => {
  if (typeof message !== 'string') return
  received.value++
  last.value = message
})
</script>

<template>
  <section aria-live="polite">
    <h2>Subscriber</h2>
    <p>Messages received: {{ received }}</p>
    <p>Last message: {{ last || '—' }}</p>
  </section>
</template>
