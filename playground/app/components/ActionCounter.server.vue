<script setup lang="ts">
const count = state(0)

function add(amount: number) {
  count.value += amount
}

defineExpose({ add })
</script>

<template>
  <output>Count: {{ count }}</output>
</template>
