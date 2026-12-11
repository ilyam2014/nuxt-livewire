<script setup lang="ts">
defineProps<{
  entryCount: number
  submittedEntry: string
}>()
</script>

<template>
  <div>
    <p>Entries seen by server: {{ entryCount }}</p>
    <p>Submitted entry <output>{{ submittedEntry || '—' }}</output></p>
  </div>
</template>
