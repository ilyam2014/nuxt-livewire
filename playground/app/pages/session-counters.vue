<template>
  <main>
    <h1>Session counters</h1>
    <p>Each counter has its own key. Reload the page to restore both values.</p>
    <SessionCounter name="first" defer />
    <SessionCounter name="second" lazy />
  </main>
</template>
