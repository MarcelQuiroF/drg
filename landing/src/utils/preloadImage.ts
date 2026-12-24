export const preloadHeroImage = (source: string, fetchPriority: "high" | "low") =>
  new Promise<void>((resolve) => {
    const image = new Image();
    image.fetchPriority = fetchPriority;
    image.onload = image.onerror = () => resolve();
    image.src = source;
  });
