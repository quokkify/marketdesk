package dev.quokkify.marketdesk.service;

import dev.quokkify.marketdesk.config.HermesMockConfig;
import dev.quokkify.marketdesk.model.MockServerExpectationPojo;
import dev.quokkify.marketdesk.model.MockServerVerificationPojo;
import dev.quokkify.service.ApiService;
import dev.quokkify.util.JsonConverter;

import io.restassured.RestAssured;
import io.restassured.http.ContentType;
import io.restassured.response.ValidatableResponse;
import io.restassured.specification.RequestSpecification;

// The control API of the stand's MockServer, which stands in for the Hermes profiles and the OLX search pages.
public class HermesMockService extends ApiService {

  private static final String EXPECTATION = "/mockserver/expectation";
  private static final String VERIFY = "/mockserver/verify";
  private static final String RETRIEVE_REQUESTS = "/mockserver/retrieve?type=REQUESTS&format=JSON";
  private static final String CLEAR_EXPECTATION = "/mockserver/clear?type=EXPECTATIONS";

  public ValidatableResponse createExpectation(MockServerExpectationPojo expectation) {
    return put(mockServer(), EXPECTATION, JsonConverter.toJsonIgnoreNulls(expectation));
  }

  public ValidatableResponse verify(MockServerVerificationPojo verification) {
    return put(mockServer(), VERIFY, JsonConverter.toJsonIgnoreNulls(verification));
  }

  // The requests the mock received that match the request, oldest first.
  public ValidatableResponse retrieveRequests(MockServerExpectationPojo.HttpRequest request) {
    return put(mockServer(), RETRIEVE_REQUESTS, JsonConverter.toJsonIgnoreNulls(request));
  }

  // Removes the expectations that match the request and keeps the recorded requests; nothing to remove is no error.
  public ValidatableResponse clearExpectations(MockServerExpectationPojo.HttpRequest request) {
    return put(mockServer(), CLEAR_EXPECTATION, JsonConverter.toJsonIgnoreNulls(request));
  }

  private RequestSpecification mockServer() {
    return RestAssured.given().spec(getRequestSpecification(HermesMockConfig.BASE_URI, ContentType.JSON));
  }
}
