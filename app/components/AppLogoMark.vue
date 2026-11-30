<script setup lang="ts">
import { LOGO_BAR, LOGO_BARS } from '~/utils/themes'

/** Logo Finemix aux couleurs du thème courant (cf. `logoSvg`). */
const { theme } = useTheme()
const gradientId = useId()
</script>

<template>
  <svg
    viewBox="0 0 48 48"
    aria-hidden="true"
  >
    <defs>
      <linearGradient
        :id="gradientId"
        x1="0"
        y1="0"
        x2="1"
        y2="1"
      >
        <stop
          offset="0"
          :stop-color="theme.logo.from"
        />
        <stop
          offset="1"
          :stop-color="theme.logo.to"
        />
      </linearGradient>
    </defs>
    <rect
      width="48"
      height="48"
      rx="12"
      :fill="`url(#${gradientId})`"
    />
    <rect
      x="1"
      y="1"
      width="46"
      height="46"
      rx="11"
      fill="none"
      stroke="#fff"
      stroke-opacity=".18"
    />
    <rect
      v-for="bar in LOGO_BARS"
      :key="bar.y"
      :x="LOGO_BAR.x"
      :y="bar.y"
      :width="bar.width"
      :height="LOGO_BAR.height"
      :rx="LOGO_BAR.height / 2"
      fill="#fff"
      :fill-opacity="bar.opacity"
    />
  </svg>
</template>
