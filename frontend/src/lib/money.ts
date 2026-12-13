export function money(value: string | number) {
  return Number(value).toLocaleString("en-IN", {
    style: "currency",
    currency: "INR",
  });
}
