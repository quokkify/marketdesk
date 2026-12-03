package dev.quokkify.marketdesk.service;

import io.restassured.response.ValidatableResponse;

public class AiUsageService extends MarketDeskApiService {

  private static final String USAGE = "/api/hermes/usage";
  private static final String STATUS = "/api/hermes/status";

  public ValidatableResponse getUsage(String token) {
    return get(authorized(token), USAGE);
  }

  // Which AI provider serves calls right now; it follows the cached health probe of the main profile.
  public ValidatableResponse getStatus(String token) {
    return get(authorized(token), STATUS);
  }

  public ValidatableResponse getUsage() {
    return get(anonymous(), USAGE);
  }
}
