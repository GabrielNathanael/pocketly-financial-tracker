import type { MetadataRoute } from "next";

const BASE_URL = "https://pocketly.gabrielnathanael.com";

export default function robots(): MetadataRoute.Robots {
  return {
    rules: {
      userAgent: "*",
      allow: "/",
      disallow: ["/api/", "/dashboard", "/transactions", "/accounts", "/settings"],
    },
    sitemap: `${BASE_URL}/sitemap.xml`,
  };
}
