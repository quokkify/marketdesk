package dev.quokkify.marketdesk.test.api;

import dev.quokkify.marketdesk.model.AccountPojo;
import dev.quokkify.marketdesk.model.ProductRequestPojo;
import dev.quokkify.marketdesk.test.BaseTest;

import org.testng.annotations.Test;

// Listing SEO rules that need no Hermes answer: the code checks of the info check and the approval guard. The tests
// that need the SEO agent are in ListingSeoHermesTest.
public class ListingSeoTest extends BaseTest {

  private static final String INFO = "info";
  private static final String FIX = "fix";
  private static final String SELLER_NOTE =
      "przed publikacją warto potwierdzić, że ta ocena jest zgodna z wybranym stanem produktu";
  private static final String SELLER_NOTE_MESSAGE = "The description contains a note meant for the seller";
  // 77 characters, as the applied nail-drill title on production.
  private static final String OVERLONG_TITLE =
      "Frezarka do paznokci elektryczna 35000 obr., zestaw z frezami, pedałem i etui";
  private static final String TITLE_TOO_LONG_REFUSAL =
      "This suggestion cannot be applied: the title is longer than 70 characters for OLX";

  // With listing SEO off the info check runs its code checks only, so no Hermes call is made.
  @Test
  public void sellerNoteInDescriptionIsInfoFix() {
    AccountPojo account = authSteps.registerNewAccount();
    verdictSteps.disableListingSeo(account);
    String productId = verdictSteps.createProduct(account,
        ProductRequestPojo.responseSample().withDescription("Projektor w dobrym stanie, " + SELLER_NOTE + "."));
    verdictSteps.verify().checkIsWithMessage(verdictSteps.analyzeAndAwait(account, productId), INFO, FIX,
        SELLER_NOTE_MESSAGE);
  }

  // Since the copy rules such a suggestion cannot be created through the API; one made before them is seeded.
  @Test
  public void overlongTitleSuggestionCannotBeApproved() {
    AccountPojo account = authSteps.registerNewAccount();
    ProductRequestPojo product = ProductRequestPojo.responseSample();
    String productId = verdictSteps.createProduct(account, product);
    String eventId = productSteps.seedPendingTitleSuggestion(productId, OVERLONG_TITLE);

    productSteps.verify().isApprovalRefused(productSteps.approveEvent(account, eventId), TITLE_TOO_LONG_REFUSAL);

    productSteps.verify().hasName(productSteps.getProduct(account, productId), product.name());
  }
}
