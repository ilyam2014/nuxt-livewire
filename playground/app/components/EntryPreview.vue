<script setup lang="ts">
defineProps<{ label: string, entry: string, entryCount: number }>()
</script>

<template>
  <p>{{ label }} <output>{{ entry || '—' }}</output> · {{ entryCount }} entries</p>
</template>
