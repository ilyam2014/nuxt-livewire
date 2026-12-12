<script setup lang="ts">
const note = sessionState('preferences.note', '')
const saves = sessionState('preferences.saves', 0, { locked: true })
</script>

<template>
  <main>
    <h1>Saved preferences</h1>
    <p>Note: {{ note || 'Empty' }}</p>
    <p>Total saves: {{ saves }}</p>
    <NuxtLink to="/session">Edit preferences</NuxtLink>
  </main>
</template>
