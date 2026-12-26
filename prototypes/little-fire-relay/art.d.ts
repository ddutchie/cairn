/** The build puts pictures inside the program (`--loader:.png=binary`). */
declare module "*.png" {
  const picture: Uint8Array;
  export default picture;
}
