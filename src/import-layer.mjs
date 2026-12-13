export default async (args, { service }) => {
  return service("bd2.community.wallpaper").importLayer(args);
};
