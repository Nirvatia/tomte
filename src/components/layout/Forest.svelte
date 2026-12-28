<script lang="ts">
  // Seeded artwork keeps the horizon fixed when the theme changes.
  function landscape() {
    let seed = 189;
    const random = () => (seed = (48271 * seed) % 2147483647) / 2147483647;
    const stars = Array.from({ length: 38 }, () => ({
      x: random() * 320,
      y: 12 + random() * 95,
      r: 0.35 + random() * 0.83,
    }));
    const layers = Array.from({ length: 5 }, (_, layer) => {
      let ridge = "M-5 185",
        left = "",
        right = "";
      for (let x = -5; x < 329; x += 3) {
        const y = Math.round(
          96 +
            layer * 16 +
            15 * Math.sin(0.024 * x + layer * 1.14) +
            7 * Math.sin(0.045 * x + layer) +
            random() * 3 +
            (layer > 2 ? 9 : 0),
        );
        ridge += "L" + x + " " + y;
        if (!layer || random() < 0.23) continue;
        const h =
          (5 + random() * 9) *
          layer *
          0.82 *
          (layer === 4 ? 0.48 + (1.05 * Math.abs(x - 160)) / 160 : 1);
        for (const dir of [-1, 1]) {
          let half = "M" + x + " " + Math.round(y - h);
          for (let t = 1; t <= 5; t++) {
            const yy = Math.round(y - h + t * 0.2 * h),
              w = (dir * h * 0.195 * (t + 1)) / 6;
            half +=
              "L" +
              Math.round(x + w) +
              " " +
              yy +
              "L" +
              Math.round(x + w * 0.49) +
              " " +
              Math.round(yy - 0.05 * h);
          }
          half += "L" + x + " " + (y + 2) + "Z";
          if (dir === 1) right += half;
          else left += half;
        }
      }
      return { ridge: ridge + "L326 185Z", left, right };
    });
    return { stars, layers };
  }
  const { stars, layers } = landscape();
</script>

<div class="forest" aria-hidden="true">
  <svg viewBox="0 0 320 180" preserveAspectRatio="none">
    <defs
      ><linearGradient id="forest-sky" x2="0" y2="1"
        ><stop stop-color="#35ceb3" stop-opacity="0" /><stop
          offset="1"
          stop-color="#35ceb3"
          stop-opacity=".16"
        /></linearGradient
      ></defs
    >
    <rect width="320" height="180" fill="url(#forest-sky)" />
    {#each stars as star (star.x)}<circle
        cx={star.x}
        cy={star.y}
        r={star.r}
        fill="var(--accent)"
        opacity=".55"
      />{/each}
    <path
      d="M225 33a11.8 11.8 0 1 0 14 15 13.5 13.5 0 0 1-14-15"
      fill="var(--accent)"
      opacity=".74"
    />
    {#each layers as layer, i (i)}<g fill={"var(--ridge" + i + ")"}
        ><path d={layer.ridge} /><path d={layer.left} /><path
          d={layer.right}
        /></g
      >{/each}
  </svg>
</div>
