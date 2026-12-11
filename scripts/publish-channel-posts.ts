import "dotenv/config";
import { db } from "../src/db";
import { publishTractChannelPosts } from "../src/lib/channels";

// Publishing the changelog into the official Tract channel is manual: the
// container start only creates the channel and its subscriptions. Run this
// before a deploy when you want the posts to go out.
async function main() {
  const result = await publishTractChannelPosts();
  console.log(
    result.published
      ? `Published ${result.published} of ${result.total} channel posts.`
      : `Nothing to publish: all ${result.total} channel posts are already out.`,
  );
}

main()
  .catch((error) => {
    console.error("Failed to publish channel posts:", error);
    process.exitCode = 1;
  })
  .finally(() => db.$client.end());
