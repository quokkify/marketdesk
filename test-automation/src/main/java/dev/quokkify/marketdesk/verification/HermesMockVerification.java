package dev.quokkify.marketdesk.verification;

import dev.quokkify.verification.BaseApiVerification;

import io.qameta.allure.Step;
import io.restassured.path.json.JsonPath;
import io.restassured.response.ValidatableResponse;
import org.apache.http.HttpStatus;
import org.hamcrest.MatcherAssert;
import org.hamcrest.Matchers;

public class HermesMockVerification extends BaseApiVerification<HermesMockVerification> {

  @Override
  protected HermesMockVerification self() {
    return this;
  }

  @Step("The mock took the canned answer")
  public HermesMockVerification isAnswerRegistered(ValidatableResponse response) {
    return verifyResponseStatusCode(response, HttpStatus.SC_CREATED);
  }

  // MockServer answers 202 when the count matches and 406, with the requests it received, when it does not.
  @Step("The mock received the expected number of calls")
  public HermesMockVerification receivedExpectedCalls(ValidatableResponse response) {
    return verifyResponseStatusCode(response, HttpStatus.SC_ACCEPTED);
  }

  @Step("The mock removed the canned answer")
  public HermesMockVerification isCleared(ValidatableResponse response) {
    return verifyResponseStatusCode(response, HttpStatus.SC_OK);
  }

  @Step("The mock recorded at least {count} matching requests")
  public HermesMockVerification hasAtLeastRequests(ValidatableResponse response, int count) {
    verifyResponseStatusCode(response, HttpStatus.SC_OK);
    response.body("size()", Matchers.greaterThanOrEqualTo(count));
    return self();
  }

  @Step("The agent was told the OLX title limit of {titleMaxLength} characters")
  public HermesMockVerification seoInputLimitsTitleTo(JsonPath input, int titleMaxLength) {
    MatcherAssert.assertThat(input.getInt("limits.titleMaxLength"), Matchers.equalTo(titleMaxLength));
    return self();
  }

  @Step("The agent was sent the search check of the buyer query {query}")
  public HermesMockVerification seoInputCarriesQuery(JsonPath input, String query) {
    MatcherAssert.assertThat(input.getList("search.queries.query", String.class), Matchers.hasItem(query));
    return self();
  }

  @Step("The agent was told the seller rejected the {field} {value}")
  public HermesMockVerification seoInputRejects(JsonPath input, String field, String value) {
    MatcherAssert.assertThat(input.getList("rejected." + field, String.class), Matchers.hasItem(value));
    return self();
  }
}
