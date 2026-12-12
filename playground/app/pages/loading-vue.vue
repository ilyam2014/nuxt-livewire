<template>
  <main>
    <h1>Loading from a Vue page</h1>
    <p>These counters have the same props and independent state.</p>
    <LoadCard defer label="Counter">
      <template #fallback><p>Preparing counter…</p></template>
    </LoadCard>
    <LoadCard lazy label="Counter" />
    <NuxtLink to="/loading">Back to the server example</NuxtLink>
  </main>
</template>
