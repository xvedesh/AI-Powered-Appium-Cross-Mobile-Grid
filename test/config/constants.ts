// Android selectors target Sauce Labs My Demo App Android 2.2.0 (mda-2.2.0-25.apk).
// Resource ids were checked against the app's source at tag 2.2.0
// (app/src/main/res/layout/*.xml); they are source-verified, not device-verified in this repo.
const MDA_ANDROID_ID = (id: string): string => `id=com.saucelabs.mydemoapp.android:id/${id}`;

export const HOME_SCREEN = {
    CATALOG_SCREEN: {
        // Baseline used '~Container for fragments', the activity-level fragment host that is
        // present on every screen (login included), so "redirected to Home" could not fail.
        // productRV exists only in fragment_product_catalog.xml.
        android: MDA_ANDROID_ID('productRV'),
        ios: '~Catalog-screen',
        web: ''
    },
    PRODUCT_LABEL: {
        // Baseline: description("test-PRODUCTS") is from a different Sauce Labs sample app.
        android: MDA_ANDROID_ID('productTV'),
        ios: '-ios predicate string:name == "Products"',
        web: '.title' 
    },
    HAMBURGER_MENU: {
        ios: '-ios predicate string:name == "More-tab-item" AND visible == 1',
        android: '~View menu',
        web: '#more'
    }
}

export const MENU_SCREEN = {
    LOGIN_MENU_ITEM: {
        ios: '~Login Button',
        android: '~Login Menu Item',
        web: '//a[text()="Login"]'
    },
    CATALOG_MENU_ITEM: {
        ios: '~Catalog Menu Item',
        android: 'android=new UiSelector().text("Catalog")',
        web: '//a[normalize-space()="Catalog"] | //button[normalize-space()="Catalog"]'
    },
}

export const LOGIN_SCREEN = {
    USERNAME: {
        ios: '-ios predicate string:type == "XCUIElementTypeTextField"',
        // Baseline: description("test-Username") (React Native sample app scheme, absent in MDA).
        android: MDA_ANDROID_ID('nameET'),
        web: '#user-name'
    },
    PASSWORD: {
        ios: '-ios predicate string:type == "XCUIElementTypeSecureTextField"',
        android: MDA_ANDROID_ID('passwordET'),
        web: '#password'
    },
    USERNAME_ERROR: {
        android: MDA_ANDROID_ID('nameErrorTV')
    },
    PASSWORD_ERROR: {
        android: MDA_ANDROID_ID('passwordErrorTV')
    },
    LOGIN_BTN: {
        ios: '-ios predicate string:type == "XCUIElementTypeButton" AND name == "Login"',
        android: 'id=com.saucelabs.mydemoapp.android:id/loginBtn',
        web: '#login-button'
    },
    USERNAME_LINK: {
        ios: '~bob@example.com',
        android: 'id=com.saucelabs.mydemoapp.android:id/username1TV',
        web: ''
    }
}

export const PURCHASE_FLOW = {
    ITEM: {
        ios: '-ios predicate string:name CONTAINS "Sauce Labs Backpack" AND name CONTAINS "(yellow)"',
        android: (productName: string) =>
            `//android.view.ViewGroup[.//android.widget.TextView[@text="${productName}"]]//android.widget.ImageView[@resource-id="com.saucelabs.mydemoapp.android:id/productIV"]`,
        web: '//*[self::a or self::button or self::div or self::span or self::p][contains(normalize-space(),"Sauce Labs Backpack") and contains(normalize-space(),"(yellow)")]'
    },
    ANDROID_SCROLL: {
        toText: (text: string) =>
            `android=new UiScrollable(new UiSelector().scrollable(true)).scrollIntoView(new UiSelector().text("${text}"))`,
        toDescriptionContains: (value: string) =>
            `android=new UiScrollable(new UiSelector().scrollable(true)).scrollIntoView(new UiSelector().descriptionContains("${value}"))`
    },
    CART_ICON: {
        ios: '-ios predicate string:name CONTAINS[c] "cart" OR label CONTAINS[c] "cart"',
        android: 'id=com.saucelabs.mydemoapp.android:id/cartIV',
        web: '//*[@id="cart" or @aria-label="cart" or @data-test="shopping-cart-link" or contains(@href,"cart")]'
    },
    PROCEED_TO_CHECKOUT_BUTTON: {
        ios: '-ios predicate string:type == "XCUIElementTypeButton" AND (name == "Proceed To Checkout" OR label == "Proceed To Checkout")',
        android: 'android=new UiScrollable(new UiSelector().scrollable(true))' +
            '.scrollIntoView(new UiSelector().descriptionContains("checkout"))',
        web: '//button[normalize-space()="Proceed To Checkout" or normalize-space()="Proceed to Checkout"]'
    },
    SHIPPING_FULL_NAME: {
        ios: '//XCUIElementTypeStaticText[contains(@name,"Full Name")]/following-sibling::XCUIElementTypeTextField[1]',
        android: 'id=com.saucelabs.mydemoapp.android:id/fullNameET',
        web: '//label[contains(normalize-space(),"Full Name")]/following::*[self::input or self::textarea][1]'
    },
    SHIPPING_ADDRESS_LINE_1: {
        ios: '//XCUIElementTypeStaticText[contains(@name,"Address Line 1")]/following-sibling::XCUIElementTypeTextField[1]',
        android: 'id=com.saucelabs.mydemoapp.android:id/address1ET',
        web: '//label[contains(normalize-space(),"Address Line 1")]/following::*[self::input or self::textarea][1]'
    },
    SHIPPING_ADDRESS_LINE_2: {
        ios: '//XCUIElementTypeStaticText[contains(@name,"Address Line 2")]/following-sibling::XCUIElementTypeTextField[1]',
        android: 'id=com.saucelabs.mydemoapp.android:id/address2ET',
        web: '//label[contains(normalize-space(),"Address Line 2")]/following::*[self::input or self::textarea][1]'
    },
    SHIPPING_CITY: {
        ios: '//XCUIElementTypeStaticText[contains(@name,"City")]/following-sibling::XCUIElementTypeTextField[1]',
        android: 'id=com.saucelabs.mydemoapp.android:id/cityET',
        web: '//label[contains(normalize-space(),"City")]/following::*[self::input or self::textarea][1]'
    },
    SHIPPING_STATE_REGION: {
        ios: '//XCUIElementTypeStaticText[contains(@name,"State/Region")]/following-sibling::XCUIElementTypeTextField[1]',
        android: 'id=com.saucelabs.mydemoapp.android:id/stateET',
        web: '//label[contains(normalize-space(),"State/Region")]/following::*[self::input or self::textarea][1]'
    },
    SHIPPING_ZIP_CODE: {
        ios: '//XCUIElementTypeStaticText[contains(@name,"Zip Code")]/following-sibling::XCUIElementTypeTextField[1]',
        android: 'id=com.saucelabs.mydemoapp.android:id/zipET',
        web: '//label[contains(normalize-space(),"Zip Code")]/following::*[self::input or self::textarea][1]'
    },
    SHIPPING_COUNTRY: {
        ios: '//XCUIElementTypeStaticText[contains(@name,"Country")]/following-sibling::XCUIElementTypeTextField[1]',
        android: 'id=com.saucelabs.mydemoapp.android:id/countryET',
        web: '//label[contains(normalize-space(),"Country")]/following::*[self::input or self::textarea][1]'
    },
    TO_PAYMENT_BUTTON: {
        ios: '-ios predicate string:type == "XCUIElementTypeButton" AND (name == "To Payment" OR label == "To Payment")',
        android: 'android=new UiScrollable(new UiSelector().scrollable(true))' +
            '.scrollIntoView(new UiSelector().descriptionContains("Saves user info for checkout"))',
        web: '//button[normalize-space()="To Payment"]'
    },
    PAYMENT_FULL_NAME: {
        ios: '(//XCUIElementTypeStaticText[contains(@name,"Full Name")]/following-sibling::XCUIElementTypeTextField)[last()]',
        android: 'id=com.saucelabs.mydemoapp.android:id/nameET',
        web: '(//label[contains(normalize-space(),"Full Name")]/following::*[self::input or self::textarea][1])[last()]'
    },
    PAYMENT_CARD_NUMBER: {
        ios: '//XCUIElementTypeStaticText[contains(@name,"Card Number")]/following-sibling::XCUIElementTypeTextField[1]',
        android: 'id=com.saucelabs.mydemoapp.android:id/cardNumberET',
        web: '//label[contains(normalize-space(),"Card Number")]/following::*[self::input or self::textarea][1]'
    },
    PAYMENT_EXPIRATION_DATE: {
        ios: '//XCUIElementTypeStaticText[contains(@name,"Expiration Date")]/following-sibling::XCUIElementTypeTextField[1]',
        android: 'id=com.saucelabs.mydemoapp.android:id/expirationDateET',
        web: '//label[contains(normalize-space(),"Expiration Date")]/following::*[self::input or self::textarea][1]'
    },
    PAYMENT_SECURITY_CODE: {
        ios: '//XCUIElementTypeStaticText[contains(@name,"Security Code")]/following-sibling::XCUIElementTypeTextField[1]',
        android: 'id=com.saucelabs.mydemoapp.android:id/securityCodeET',
        web: '//label[contains(normalize-space(),"Security Code")]/following::*[self::input or self::textarea][1]'
    },
    BILLING_ADDRESS_CHECKBOX: {
        ios: '//XCUIElementTypeSwitch[1] | //XCUIElementTypeButton[contains(@name,"billing address")] | //XCUIElementTypeOther[contains(@name,"billing address")]',
        android: '~Select if User billing address and shipping address are same',
        web: '//input[@type="checkbox" and (contains(@id,"billing") or contains(@name,"billing"))] | //label[contains(normalize-space(),"My billing address is the same as my shipping address")]/preceding::input[@type="checkbox"][1]'
    },
    REVIEW_ORDER_BUTTON: {
        ios: '-ios predicate string:type == "XCUIElementTypeButton" AND (name == "Review Order" OR label == "Review Order")',
        android: '~Saves payment info and launches screen to review checkout data',
        web: '//button[normalize-space()="Review Order"]'
    },
    REVIEW_ORDER_PAGE_ANCHOR: {
        ios: '-ios predicate string:name CONTAINS "Review your order"',
        android: 'id=com.saucelabs.mydemoapp.android:id/checkoutTitleTV',
        web: '//*[contains(normalize-space(),"Review your order")]'
    },
    PLACE_ORDER_BUTTON: {
        ios: '-ios predicate string:type == "XCUIElementTypeButton" AND (name == "Place Order" OR label == "Place Order")',
        android: '~Completes the process of checkout',
        web: '//button[normalize-space()="Place Order"]'
    },
    CHECKOUT_COMPLETE_PAGE_ANCHOR: {
        ios: '-ios predicate string:name CONTAINS "Checkout Complete" OR name CONTAINS "Thank you for your order"',
        android: 'id=com.saucelabs.mydemoapp.android:id/completeTV',
        web: '//*[contains(normalize-space(),"Checkout Complete") or contains(normalize-space(),"Thank you for your order")]'
    },
    CONTINUE_SHOPPING_BUTTON: {
        ios: '-ios predicate string:type == "XCUIElementTypeButton" AND (name == "Continue Shopping" OR label == "Continue Shopping")',
        android: '~Tap to open catalog',
        web: '//button[normalize-space()="Continue Shopping"]'
    }
}

// Cart, product-detail and checkout-validation selectors for My Demo App Android 2.2.0.
// Sources (tag 2.2.0): fragment_cart.xml, item_my_cart.xml, fragment_product_detail.xml,
// fragment_checkout_info.xml, menu_header_layout.xml. Accessibility ids are the
// android:contentDescription strings from res/values/strings.xml.
export const CART_SCREEN = {
    CART_BADGE_COUNT: { android: MDA_ANDROID_ID('cartTV') },
    PRODUCT_DETAIL_PRICE: { android: MDA_ANDROID_ID('priceTV') },
    LINE_TITLE: { android: MDA_ANDROID_ID('titleTV') },
    LINE_PRICE: { android: MDA_ANDROID_ID('priceTV') },
    LINE_QUANTITY: { android: MDA_ANDROID_ID('noTV') },
    INCREASE_QUANTITY: { android: '~Increase item quantity' },
    DECREASE_QUANTITY: { android: '~Decrease item quantity' },
    REMOVE_ITEM: { android: '~Removes product from cart' },
    ITEMS_COUNT: { android: MDA_ANDROID_ID('itemsTV') },
    TOTAL_PRICE: { android: MDA_ANDROID_ID('totalPriceTV') },
    EMPTY_CART_TITLE: { android: MDA_ANDROID_ID('noItemTitleTV') }
};

// Required shipping fields and their error views (CheckoutInfoFragment.java toggles these).
export const CHECKOUT_VALIDATION = {
    REQUIRED_FIELD_ERRORS: {
        android: [
            { field: 'fullName', selector: MDA_ANDROID_ID('fullNameErrorTV') },
            { field: 'addressLine1', selector: MDA_ANDROID_ID('address1ErrorTV') },
            { field: 'city', selector: MDA_ANDROID_ID('cityErrorTV') },
            { field: 'zipCode', selector: MDA_ANDROID_ID('zipErrorTV') },
            { field: 'country', selector: MDA_ANDROID_ID('countryErrorTV') }
        ]
    }
};

export const MDA_ANDROID_PACKAGE = 'com.saucelabs.mydemoapp.android';
