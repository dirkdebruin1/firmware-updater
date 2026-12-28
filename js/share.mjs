// Some desktop browsers and embedded pages cannot share files. Always offer download.
export function offerLog(container, text, name) {
  const file = new File([text], name, { type: "text/plain" });
  const link = container.querySelector("a[download]");
  const share = container.querySelector("button");
  const hint = container.querySelector("output");
  if (link.href) URL.revokeObjectURL(link.href);
  link.href = URL.createObjectURL(file);
  link.download = name;
  container.hidden = false;
  hint.textContent = "";
  share.hidden = true;
  try {
    if (!navigator.share || !navigator.canShare?.({ files: [file] })) return;
  } catch {
    return;
  }
  share.hidden = false;
  share.onclick = async () => {
    try {
      await navigator.share({ files: [file], title: "Trilling firmware support" });
    } catch (error) {
      if (error.name !== "AbortError")
        hint.textContent =
          "File sharing is unavailable here. Download the log and attach it to your message.";
    }
  };
}
